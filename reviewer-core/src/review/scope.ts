import type { Finding } from '@devdigest/shared';
import type { ReviewIntent } from '../prompt.js';

const RANK: Record<Finding['severity'], number> = { CRITICAL: 3, WARNING: 2, SUGGESTION: 1 };

/** Identity of a finding for collapsing out-of-scope duplicates. */
const dupKey = (f: Finding): string => JSON.stringify([f.file, f.category, f.title]);

/** CRITICAL, or a security finding of at least WARNING: never dropped for being out of scope. */
function isSerious(f: Finding): boolean {
  return f.severity === 'CRITICAL' || (f.category === 'security' && RANK[f.severity] >= RANK.WARNING);
}

/**
 * Scope filter. Drops out-of-scope findings that are not serious; serious
 * out-of-scope duplicates (same file, category, title) collapse to the most
 * severe one (first on ties) with its severity unchanged. Without an intent,
 * or with `low` confidence, nothing changes.
 */
export function applyScopeFilter(
  findings: Finding[],
  intent?: ReviewIntent,
): { kept: Finding[]; filtered: Finding[] } {
  if (!intent || intent.confidence === 'low') return { kept: findings, filtered: [] };

  const filtered: Finding[] = [];
  const survivors: Finding[] = [];
  const winners = new Map<string, Finding>();
  for (const f of findings) {
    if (f.scope !== 'out') {
      survivors.push(f);
      continue;
    }
    if (!isSerious(f)) {
      filtered.push(f);
      continue;
    }
    survivors.push(f);
    const key = dupKey(f);
    const cur = winners.get(key);
    if (!cur || RANK[f.severity] > RANK[cur.severity]) winners.set(key, f);
  }

  const kept: Finding[] = [];
  for (const f of survivors) {
    if (f.scope === 'out' && isSerious(f)) {
      const key = dupKey(f);
      if (winners.get(key) !== f) {
        filtered.push(f);
        continue;
      }
    }
    kept.push(f);
  }
  return { kept, filtered };
}
