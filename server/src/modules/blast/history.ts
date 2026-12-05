import type { PrFile, PrHistoryResponse } from '@devdigest/shared';
import { ConfigError, NotFoundError } from '../../platform/errors.js';
import { PRIOR_PRS_LIMIT } from './constants.js';
import type { HistoryServiceDeps } from './ports.js';

/**
 * Paths to look up, best first: files the PR *modified* (it deleted lines, so
 * they existed before) ahead of pure additions (likely new files with no
 * history), each group by churn desc. The adapter only queries the first few,
 * so a PR that adds several large new files must not spend those slots on them.
 */
export function historyPaths(files: PrFile[]): string[] {
  const stats = new Map<string, { churn: number; deletions: number }>();
  for (const f of files) {
    const s = stats.get(f.path) ?? { churn: 0, deletions: 0 };
    s.churn += f.additions + f.deletions;
    s.deletions += f.deletions;
    stats.set(f.path, s);
  }
  return [...stats.entries()]
    .sort(([, a], [, b]) => Number(b.deletions > 0) - Number(a.deletions > 0) || b.churn - a.churn)
    .map(([path]) => path);
}

/** Merged PRs that touched the same files as a stored PR, read live from GitHub. Never throws on GitHub trouble. */
export class PrHistoryService {
  constructor(private readonly deps: HistoryServiceDeps) {}

  async forPull(workspaceId: string, prId: string): Promise<PrHistoryResponse> {
    const found = await this.deps.pulls.findPull(workspaceId, prId);
    if (!found?.repo) throw new NotFoundError('Pull request not found');
    const { pull, repo } = found;

    const stored = await this.deps.pulls.storedDetail(prId);
    const files = stored.files.length > 0 ? stored.files : (await this.deps.loadDetail(workspaceId, prId)).files;
    const paths = historyPaths(files);
    if (paths.length === 0) return { history: [], unavailable_reason: null };

    try {
      const github = await this.deps.github();
      const merged = await github.listMergedPullsTouching(
        { owner: repo.owner, name: repo.name },
        paths,
        {
          excludeNumber: pull.number,
          limit: PRIOR_PRS_LIMIT,
          ...(pull.openedAt ? { before: pull.openedAt.toISOString() } : {}),
        },
      );
      return {
        history: merged.map((m) => ({
          pr_number: m.number,
          title: m.title,
          merged_at: m.mergedAt,
          author: m.author,
          files_overlap: [...m.filesOverlap].sort(),
          notes: '',
        })),
        unavailable_reason: null,
      };
    } catch (err) {
      if (err instanceof ConfigError) return { history: [], unavailable_reason: 'github_unavailable' };
      this.deps.log.warn({ err, prId }, 'prior-PR lookup failed');
      return { history: [], unavailable_reason: 'github_error' };
    }
  }
}
