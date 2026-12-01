import { describe, it, expect, vi } from 'vitest';
import { SmartDiff } from '@devdigest/shared';
import type { FindingRecord, PrFile, ReviewRecord } from '@devdigest/shared';
import { NotFoundError } from '../src/platform/errors.js';
import { SmartDiffService } from '../src/modules/smart-diff/service.js';
import type { SmartDiffServiceDeps } from '../src/modules/smart-diff/ports.js';
import type { PullRecord } from '../src/modules/pulls/ports.js';

/** Hermetic use-case test: SmartDiffService over in-memory fakes of its two narrow ports. */

const WS = 'ws-1';
const PR = 'pr-1';

function file(path: string, additions = 1, deletions = 1): PrFile {
  return { path, additions, deletions };
}

function finding(id: string, path: string, line: number): FindingRecord {
  return {
    id,
    severity: 'WARNING',
    category: 'bug',
    title: id,
    file: path,
    start_line: line,
    end_line: line,
    rationale: 'r',
    confidence: 0.9,
    review_id: 'rv',
    accepted_at: null,
    dismissed_at: null,
  };
}

function review(
  agent: string | null,
  at: string,
  findings: FindingRecord[],
  kind: 'review' | 'summary' = 'review',
): ReviewRecord {
  return {
    id: `${agent}-${at}`,
    pr_id: PR,
    agent_id: agent,
    run_id: null,
    kind,
    verdict: null,
    summary: null,
    score: null,
    model: null,
    created_at: at,
    findings,
  };
}

function pullRecord(): PullRecord {
  return {
    id: PR,
    repoId: 'repo-1',
    number: 1,
    title: 't',
    author: 'a',
    branch: 'feat',
    base: 'main',
    headSha: 'abc',
    lastReviewedSha: null,
    additions: 0,
    deletions: 0,
    filesCount: 0,
    status: 'open',
    body: null,
    openedAt: null,
    updatedAt: null,
  };
}

function makeService(opts: { files?: PrFile[]; reviews?: ReviewRecord[] } = {}) {
  const findPull = vi.fn<SmartDiffServiceDeps['pulls']['findPull']>(async (ws, prId) =>
    ws === WS && prId === PR ? { pull: pullRecord(), repo: null } : null,
  );
  const storedDetail = vi.fn<SmartDiffServiceDeps['pulls']['storedDetail']>(async () => ({
    files: opts.files ?? [],
    commits: [],
  }));
  const reviewsForPull = vi.fn<SmartDiffServiceDeps['reviews']['reviewsForPull']>(async () => opts.reviews ?? []);
  const deps: SmartDiffServiceDeps = {
    pulls: { findPull, storedDetail },
    reviews: { reviewsForPull },
  };
  return { service: new SmartDiffService(deps), findPull, storedDetail, reviewsForPull };
}

describe('SmartDiffService.forPull', () => {
  it('a PR outside the workspace → NotFoundError, reviews never read', async () => {
    const { service, reviewsForPull } = makeService();
    await expect(service.forPull('other-ws', PR)).rejects.toBeInstanceOf(NotFoundError);
    await expect(service.forPull(WS, 'missing')).rejects.toBeInstanceOf(NotFoundError);
    expect(reviewsForPull).not.toHaveBeenCalled();
  });

  it('composes stored files with the latest finding lines per agent', async () => {
    const { service, storedDetail, reviewsForPull } = makeService({
      files: [file('src/a.ts', 2, 1), file('pnpm-lock.yaml', 10, 0), file('src/a.test.ts')],
      reviews: [
        review('A', '2026-01-01T00:00:00Z', [finding('old', 'src/a.ts', 5)]),
        review('A', '2026-01-02T00:00:00Z', [finding('new', 'src/a.ts', 7), finding('t', 'src/a.test.ts', 2)]),
        review('A', '2026-01-09T00:00:00Z', [finding('sum', 'src/a.ts', 99)], 'summary'),
        review('B', '2026-01-01T00:00:00Z', [finding('b', 'src/a.ts', 3)]),
      ],
    });

    const result = await service.forPull(WS, PR);

    expect(storedDetail).toHaveBeenCalledWith(PR);
    expect(reviewsForPull).toHaveBeenCalledWith(PR);
    expect(() => SmartDiff.parse(result)).not.toThrow();
    const core = result.groups.find((g) => g.role === 'core')!;
    expect(core.files).toEqual([
      expect.objectContaining({ path: 'src/a.ts', additions: 2, deletions: 1, finding_lines: [3, 7] }),
    ]);
    expect(result.groups.find((g) => g.role === 'tests')!.files[0]!.finding_lines).toEqual([2]);
    expect(result.groups.find((g) => g.role === 'boilerplate')!.files[0]!.path).toBe('pnpm-lock.yaml');
    expect(result.split_suggestion.total_lines).toBe(3 + 10 + 2);
  });

  it('a PR with no reviews has every finding_lines empty', async () => {
    const { service } = makeService({ files: [file('src/a.ts'), file('docs/x.md')] });
    const result = await service.forPull(WS, PR);
    const lines = result.groups.flatMap((g) => g.files).map((f) => f.finding_lines);
    expect(lines).toHaveLength(2);
    expect(lines.every((l) => l.length === 0)).toBe(true);
  });
});
