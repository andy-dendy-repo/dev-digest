import type { FindingRecord, PrFile, ReviewRecord, SmartDiff, SmartDiffFile, SmartDiffRole } from '@devdigest/shared';
import { classifyFile } from './classify.js';
import { SMART_DIFF_ROLE_ORDER } from './constants.js';

type ReviewIn = Pick<ReviewRecord, 'agent_id' | 'kind' | 'created_at' | 'findings'>;

/**
 * Findings of the newest `review`-kind review of each agent (`agent_id: null` is one bucket).
 * Independent of input order; ties keep the first review. Dismissed/accepted findings stay.
 */
export function latestFindingsPerAgent(reviews: ReviewIn[]): FindingRecord[] {
  const newest = new Map<string | null, { at: number; review: ReviewIn }>();
  for (const review of reviews) {
    if (review.kind !== 'review') continue;
    const at = Date.parse(review.created_at);
    const current = newest.get(review.agent_id);
    if (!current || at > current.at) newest.set(review.agent_id, { at, review });
  }
  return [...newest.values()].flatMap((e) => e.review.findings);
}

/** Group changed files by role (five groups, display order) with the lines that carry findings. */
export function buildSmartDiff(
  files: Pick<PrFile, 'path' | 'additions' | 'deletions'>[],
  findings: Pick<FindingRecord, 'file' | 'start_line'>[],
): SmartDiff {
  const linesByPath = new Map<string, Set<number>>();
  for (const f of findings) {
    const set = linesByPath.get(f.file) ?? new Set<number>();
    set.add(f.start_line);
    linesByPath.set(f.file, set);
  }

  // Classify each file once, then bucket by role.
  const byRole = new Map<SmartDiffRole, SmartDiffFile[]>(SMART_DIFF_ROLE_ORDER.map((role) => [role, []]));
  for (const f of files) {
    byRole.get(classifyFile(f.path))!.push({
      path: f.path,
      additions: f.additions,
      deletions: f.deletions,
      finding_lines: [...(linesByPath.get(f.path) ?? [])].sort((a, b) => a - b),
    });
  }
  const groups = SMART_DIFF_ROLE_ORDER.map((role) => ({ role, files: byRole.get(role)! }));

  const totalLines = files.reduce((sum, f) => sum + f.additions + f.deletions, 0);
  return {
    groups,
    split_suggestion: { too_big: false, total_lines: totalLines, proposed_splits: [] },
  };
}
