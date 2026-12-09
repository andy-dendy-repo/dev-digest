import type { BlastRadiusResponse, ChangedSymbol, BlastCaller } from "@devdigest/shared";
import { githubBlobUrl } from "@/lib/github-urls";
import { HISTORY_REASON_FALLBACK_KEY, HISTORY_REASON_KEY } from "./constants";

export interface BlastCounts {
  symbols: number;
  callers: number;
  endpoints: number;
  crons: number;
}

/** Summary-row numbers. Endpoints and crons are unique across groups; callers are summed. */
export function blastCounts(data: BlastRadiusResponse): BlastCounts {
  const endpoints = new Set<string>();
  const crons = new Set<string>();
  let callers = 0;
  for (const g of data.downstream) {
    callers += g.callers.length;
    g.endpoints_affected.forEach((e) => endpoints.add(e));
    g.crons_affected.forEach((c) => crons.add(c));
  }
  return { symbols: data.changed_symbols.length, callers, endpoints: endpoints.size, crons: crons.size };
}

/** Changed symbols that have no downstream group (nothing calls them outside their own file). */
export function symbolsWithoutCallers(data: BlastRadiusResponse): ChangedSymbol[] {
  const withCallers = new Set(data.downstream.map((g) => g.symbol));
  return data.changed_symbols.filter((s) => !withCallers.has(s.name));
}

/** Files that declare a symbol of this name (usually one). */
export function declaringFiles(data: BlastRadiusResponse, symbol: string): string[] {
  return data.changed_symbols.filter((s) => s.name === symbol).map((s) => s.file);
}

/** The sha caller lines belong to: the index's sha, else the PR head. */
export function linkSha(data: BlastRadiusResponse, headSha: string | null): string | null {
  return data.indexed_sha ?? headSha;
}

/** GitHub link for a caller location, or null when the repo or sha is unknown. */
export function callerHref(repoFullName: string | null, sha: string | null, caller: BlastCaller): string | null {
  if (!repoFullName || !sha) return null;
  return githubBlobUrl(repoFullName, sha, caller.file, caller.line);
}

/** Message key for the prior-PRs unavailable reason. */
export function historyReasonKey(reason: string): string {
  return isHistoryReason(reason) ? HISTORY_REASON_KEY[reason] : HISTORY_REASON_FALLBACK_KEY;
}

/** Own-key guard: `in` would also accept inherited keys such as `toString`. */
function isHistoryReason(reason: string): reason is keyof typeof HISTORY_REASON_KEY {
  return Object.hasOwn(HISTORY_REASON_KEY, reason);
}
