import type { BlastDownstream, BlastRadiusResponse, DegradedReason } from '@devdigest/shared';
import type { BlastResult, IndexState } from '../repo-intel/types.js';

/** Counts the summary line is built from. */
export interface BlastCounts {
  symbols: number;
  callers: number;
  endpoints: number;
  crons: number;
}

export interface BlastLimits {
  max_callers_per_symbol: number;
  bfs_depth: number;
}

export interface ToBlastResponseOptions {
  limits: BlastLimits;
  /** The repo-intel feature flag; the facade reports `no_data` when it is off. */
  intelEnabled: boolean;
}

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

/** Deterministic one-line summary, e.g. "3 changed symbols · 12 callers · 2 endpoints · 4 crons". */
export function blastSummary(counts: BlastCounts): string {
  return [
    plural(counts.symbols, 'changed symbol', 'changed symbols'),
    plural(counts.callers, 'caller', 'callers'),
    plural(counts.endpoints, 'endpoint', 'endpoints'),
    plural(counts.crons, 'cron', 'crons'),
  ].join(' · ');
}

/**
 * One group per changed symbol that has callers outside its own declaring
 * file(s). Endpoints and crons are attributed through the callers' files.
 */
export function groupDownstream(
  result: BlastResult,
  maxCallersPerSymbol: number,
): BlastDownstream[] {
  const declaringFiles = new Map<string, Set<string>>();
  for (const s of result.changedSymbols) {
    const files = declaringFiles.get(s.name);
    if (files) files.add(s.file);
    else declaringFiles.set(s.name, new Set([s.file]));
  }

  const bySymbol = new Map<string, typeof result.callers>();
  for (const c of result.callers) {
    const rows = bySymbol.get(c.viaSymbol);
    if (rows) rows.push(c);
    else bySymbol.set(c.viaSymbol, [c]);
  }

  const groups: BlastDownstream[] = [];
  for (const [symbol, raw] of bySymbol) {
    const declared = declaringFiles.get(symbol);
    const kept = raw
      .filter((c) => !declared?.has(c.file))
      .sort((a, b) => b.rank - a.rank || cmp(a.file, b.file) || a.line - b.line);

    const seen = new Set<string>();
    const callers: BlastDownstream['callers'] = [];
    for (const c of kept) {
      const key = `${c.file}:${c.line}:${c.symbol}`;
      if (seen.has(key)) continue;
      seen.add(key);
      callers.push({ name: c.symbol, file: c.file, line: c.line });
    }
    if (callers.length === 0) continue;

    const endpoints = new Set<string>();
    const crons = new Set<string>();
    for (const file of new Set(callers.map((c) => c.file))) {
      const facts = result.factsByFile?.[file];
      for (const e of facts?.endpoints ?? []) endpoints.add(e);
      for (const k of facts?.crons ?? []) crons.add(k);
    }

    groups.push({
      symbol,
      callers,
      endpoints_affected: [...endpoints].sort(cmp),
      crons_affected: [...crons].sort(cmp),
      rank: Math.max(...kept.map((c) => c.rank)),
      truncated: raw.length >= maxCallersPerSymbol,
    });
  }

  return groups.sort(
    (a, b) => b.rank - a.rank || b.callers.length - a.callers.length || cmp(a.symbol, b.symbol),
  );
}

/** Why (if at all) the map is incomplete. The flag outranks the facade's own verdict. */
export function resolveDegradation(
  result: BlastResult,
  state: IndexState,
  intelEnabled: boolean,
): { degraded: boolean; reason: DegradedReason | null } {
  if (!intelEnabled) return { degraded: true, reason: 'flag_off' };
  if (result.degraded) {
    return { degraded: true, reason: state.degradedReason ?? result.reason ?? 'no_data' };
  }
  if (state.status === 'partial') return { degraded: true, reason: 'index_partial' };
  return { degraded: false, reason: null };
}

/** Maps the facade result + index state onto the `GET /pulls/:id/blast` contract. */
export function toBlastResponse(
  result: BlastResult,
  state: IndexState,
  opts: ToBlastResponseOptions,
): BlastRadiusResponse {
  const downstream = groupDownstream(result, opts.limits.max_callers_per_symbol);
  const endpoints = new Set(downstream.flatMap((g) => g.endpoints_affected));
  const crons = new Set(downstream.flatMap((g) => g.crons_affected));
  const summary = blastSummary({
    symbols: result.changedSymbols.length,
    callers: downstream.reduce((n, g) => n + g.callers.length, 0),
    endpoints: endpoints.size,
    crons: crons.size,
  });
  const { degraded, reason } = resolveDegradation(result, state, opts.intelEnabled);

  return {
    changed_symbols: result.changedSymbols.map((s) => ({ name: s.name, file: s.file, kind: s.kind })),
    downstream,
    summary,
    degraded,
    reason,
    indexed_sha: state.lastIndexedSha || null,
    limits: opts.limits,
  };
}
