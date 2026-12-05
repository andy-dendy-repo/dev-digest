import { describe, it, expect, vi } from 'vitest';
import { PrHistoryResponse } from '@devdigest/shared';
import type { GitHubClient, PrFile } from '@devdigest/shared';
import { ConfigError, ExternalServiceError } from '../src/platform/errors.js';
import { NotFoundError } from '../src/platform/errors.js';
import { MockGitHubClient } from '../src/adapters/mocks.js';
import { historyPaths, PrHistoryService } from '../src/modules/blast/history.js';
import type { HistoryServiceDeps } from '../src/modules/blast/ports.js';
import type { PullRecord } from '../src/modules/pulls/ports.js';

/** Hermetic use-case test: PrHistoryService over in-memory fakes. */

const WS = 'ws-1';
const PR = 'pr-1';
const REPO = { id: 'repo-1', owner: 'acme', name: 'api' };
const OPENED = new Date('2026-03-01T00:00:00Z');
const pull = { id: PR, repoId: 'repo-1', number: 7, openedAt: OPENED } as unknown as PullRecord;
const file = (path: string, additions: number, deletions = 0): PrFile => ({ path, additions, deletions });

const MERGED = [
  { number: 3, title: 'Older', author: 'ann', mergedAt: '2026-01-01T00:00:00Z', filesOverlap: ['b.ts', 'a.ts'] },
  { number: 4, title: 'Newer', author: 'bob', mergedAt: '2026-02-01T00:00:00Z', filesOverlap: ['c.ts'] },
];

function build(over: {
  found?: boolean;
  stored?: PrFile[];
  loaded?: PrFile[];
  github?: () => Promise<Pick<GitHubClient, 'listMergedPullsTouching'>>;
}) {
  const loadDetail = vi.fn(async () => ({ files: over.loaded ?? [] }));
  const log = { info: vi.fn(), warn: vi.fn() };
  const deps: HistoryServiceDeps = {
    pulls: {
      findPull: async () => (over.found === false ? null : { pull, repo: REPO }),
      storedDetail: async () => ({ files: over.stored ?? [], commits: [] }),
    },
    loadDetail,
    github: over.github ?? (async () => new MockGitHubClient({ mergedPulls: MERGED })),
    log,
  };
  return { svc: new PrHistoryService(deps), loadDetail, log };
}

describe('PrHistoryService.forPull', () => {
  it('maps merged PRs to history items (notes empty, overlap sorted) and satisfies the contract', async () => {
    const t = build({ stored: [file('a.ts', 1)] });
    const out = await t.svc.forPull(WS, PR);
    expect(PrHistoryResponse.parse(out)).toEqual(out);
    expect(out.unavailable_reason).toBeNull();
    expect(out.history).toEqual([
      { pr_number: 4, title: 'Newer', merged_at: '2026-02-01T00:00:00Z', author: 'bob', files_overlap: ['c.ts'], notes: '' },
      { pr_number: 3, title: 'Older', merged_at: '2026-01-01T00:00:00Z', author: 'ann', files_overlap: ['a.ts', 'b.ts'], notes: '' },
    ]);
  });

  it('passes paths by churn desc, excludes the current PR, limits to 5 and looks only before it was opened', async () => {
    const gh = new MockGitHubClient({ mergedPulls: MERGED });
    const t = build({
      stored: [file('small.ts', 1), file('big.ts', 50, 10), file('mid.ts', 5, 5), file('big.ts', 0)],
      github: async () => gh,
    });
    await t.svc.forPull(WS, PR);
    expect(gh.historyCalls).toHaveLength(1);
    expect(gh.historyCalls[0]!.paths).toEqual(['big.ts', 'mid.ts', 'small.ts']);
    expect(gh.historyCalls[0]!.opts).toEqual({ excludeNumber: 7, limit: 5, before: OPENED.toISOString() });
  });

  it('loads the detail when no files are stored', async () => {
    const t = build({ stored: [], loaded: [file('x.ts', 2)] });
    await t.svc.forPull(WS, PR);
    expect(t.loadDetail).toHaveBeenCalledTimes(1);
  });

  it('404s a PR outside the workspace', async () => {
    await expect(build({ found: false }).svc.forPull(WS, PR)).rejects.toBeInstanceOf(NotFoundError);
  });

  it('returns an empty list with github_unavailable when there is no token', async () => {
    const t = build({
      stored: [file('a.ts', 1)],
      github: async () => {
        throw new ConfigError('no token');
      },
    });
    const out = await t.svc.forPull(WS, PR);
    expect(out).toEqual({ history: [], unavailable_reason: 'github_unavailable' });
    expect(t.log.warn).not.toHaveBeenCalled();
  });

  it('returns an empty list with github_error (and warns) when GitHub throws', async () => {
    const t = build({
      stored: [file('a.ts', 1)],
      github: async () => ({
        listMergedPullsTouching: async () => {
          throw new ExternalServiceError('boom');
        },
      }),
    });
    const out = await t.svc.forPull(WS, PR);
    expect(out).toEqual({ history: [], unavailable_reason: 'github_error' });
    expect(t.log.warn).toHaveBeenCalledTimes(1);
  });

  it('makes no GitHub call when the PR has no files', async () => {
    const github = vi.fn(async () => new MockGitHubClient({ mergedPulls: MERGED }));
    const t = build({ stored: [], loaded: [], github });
    const out = await t.svc.forPull(WS, PR);
    expect(out).toEqual({ history: [], unavailable_reason: null });
    expect(github).not.toHaveBeenCalled();
  });
});

describe('historyPaths', () => {
  it('puts modified files (with deletions) before pure additions, each by churn desc', () => {
    expect(
      historyPaths([file('new-big.ts', 400, 0), file('edited.ts', 3, 2), file('new-small.ts', 10, 0), file('hot.ts', 40, 20)]),
    ).toEqual(['hot.ts', 'edited.ts', 'new-big.ts', 'new-small.ts']);
  });
});
