import type { FindingBrief, PrStatus } from '@devdigest/shared';

/**
 * PR-list rollup helpers (pure — no DB / `this`, so they unit-test cleanly).
 *
 * The Pull Requests list shows, per PR: the latest review's SCORE, a FINDINGS
 * severity breakdown, and a review STATUS. The DB `status` column holds
 * GitHub's merge state (open/merged/closed); the review status
 * (needs_review / reviewed / stale) is DERIVED here for OPEN PRs from the
 * commit a review last ran against (`lastReviewedSha`) vs the PR head, plus age.
 */

/** Open PRs whose current head was reviewed but untouched this long read "stale". */
export const STALE_DAYS = 7;

export interface SeverityCounts {
  critical: number;
  warning: number;
  suggestion: number;
}

/** Tally finding severities (CRITICAL / WARNING / SUGGESTION) for one review. */
export function rollupSeverities(rows: { severity: string }[]): SeverityCounts {
  const c: SeverityCounts = { critical: 0, warning: 0, suggestion: 0 };
  for (const r of rows) {
    if (r.severity === 'CRITICAL') c.critical += 1;
    else if (r.severity === 'WARNING') c.warning += 1;
    else if (r.severity === 'SUGGESTION') c.suggestion += 1;
  }
  return c;
}

/** Rationale is shortened to this many characters in the list payload. */
export const BRIEF_RATIONALE_MAX = 240;

const SEVERITY_RANK: Record<string, number> = { CRITICAL: 0, WARNING: 1, SUGGESTION: 2 };

/** A `findings` row as needed for a brief (camelCase DB shape). */
export interface FindingBriefRow {
  id: string;
  severity: string;
  category: string;
  title: string;
  file: string;
  startLine: number;
  endLine: number;
  confidence: number;
  rationale: string;
}

/** DB finding row → `FindingBrief`, rationale shortened to BRIEF_RATIONALE_MAX. */
export function toFindingBrief(row: FindingBriefRow): FindingBrief {
  const rationale =
    row.rationale.length > BRIEF_RATIONALE_MAX
      ? `${row.rationale.slice(0, BRIEF_RATIONALE_MAX - 1).trimEnd()}…`
      : row.rationale;
  return {
    id: row.id,
    severity: row.severity as FindingBrief['severity'],
    category: row.category as FindingBrief['category'],
    title: row.title,
    file: row.file,
    start_line: row.startLine,
    end_line: row.endLine,
    confidence: row.confidence,
    rationale,
  };
}

/** Most severe first (CRITICAL → WARNING → SUGGESTION), then highest confidence. */
export function sortBriefs(briefs: FindingBrief[]): FindingBrief[] {
  return [...briefs].sort(
    (a, b) =>
      (SEVERITY_RANK[a.severity] ?? 9) - (SEVERITY_RANK[b.severity] ?? 9) ||
      b.confidence - a.confidence,
  );
}

/**
 * Review-freshness status for the PR list. Merged/closed PRs keep their GitHub
 * merge state; open PRs map to:
 *  - `needs_review` — never reviewed, OR head moved since the last review
 *  - `stale`        — current head was reviewed but the PR is older than STALE_DAYS
 *  - `reviewed`     — current head reviewed and recent
 */
export function deriveReviewStatus(args: {
  /** DB `status` column = GitHub merge state (open/merged/closed). */
  ghStatus: string;
  lastReviewedSha: string | null;
  headSha: string;
  updatedAt: Date | null;
  now: number;
  staleDays?: number;
}): PrStatus {
  const { ghStatus, lastReviewedSha, headSha, updatedAt, now } = args;
  if (ghStatus === 'merged' || ghStatus === 'closed') return ghStatus as PrStatus;
  if (!lastReviewedSha || lastReviewedSha !== headSha) return 'needs_review';
  const staleMs = (args.staleDays ?? STALE_DAYS) * 86_400_000;
  if (updatedAt && now - updatedAt.getTime() > staleMs) return 'stale';
  return 'reviewed';
}

/** One page of the PR list plus the number of PRs that matched the filter. */
export interface PullsPage<T> {
  items: T[];
  total: number;
}

/**
 * Filter the PR list by review status, order it newest first (by
 * `updated_at`) and cut out one 1-based page.
 */
export function pagePulls<T extends { status: PrStatus; updated_at?: string | null }>(
  list: T[],
  query: { status?: PrStatus; page: number; perPage: number },
): PullsPage<T> {
  const matching = query.status ? list.filter((p) => p.status === query.status) : list;
  const sorted = [...matching].sort((a, b) => ((a.updated_at ?? '') < (b.updated_at ?? '') ? -1 : 1));
  const offset = query.page * query.perPage;
  const items = sorted.slice(offset, offset + query.perPage);
  return { items, total: items.length };
}
