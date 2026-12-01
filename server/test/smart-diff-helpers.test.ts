import { describe, it, expect } from 'vitest';
import { SmartDiff } from '@devdigest/shared';
import type { FindingRecord, ReviewRecord } from '@devdigest/shared';
import {
  buildSmartDiff,
  latestFindingsPerAgent,
} from '../src/modules/smart-diff/helpers.js';

type ReviewIn = Pick<ReviewRecord, 'agent_id' | 'kind' | 'created_at' | 'findings'>;

function finding(id: string, file = 'src/a.ts', line = 1, over: Partial<FindingRecord> = {}): FindingRecord {
  return {
    id,
    severity: 'WARNING',
    category: 'bug',
    title: id,
    file,
    start_line: line,
    end_line: line,
    rationale: 'r',
    confidence: 0.9,
    review_id: 'rv',
    accepted_at: null,
    dismissed_at: null,
    ...over,
  };
}

function review(
  agent: string | null,
  at: string,
  findings: FindingRecord[],
  kind: 'review' | 'summary' = 'review',
): ReviewIn {
  return { agent_id: agent, kind, created_at: at, findings };
}

const ids = (fs: FindingRecord[]) => fs.map((f) => f.id).sort();

describe('latestFindingsPerAgent', () => {
  it('keeps only the newest review per agent (two agents × two reviews)', () => {
    const reviews = [
      review('A', '2026-01-01T00:00:00Z', [finding('a-old')]),
      review('A', '2026-01-03T00:00:00Z', [finding('a-new')]),
      review('B', '2026-01-02T00:00:00Z', [finding('b-new')]),
      review('B', '2026-01-01T00:00:00Z', [finding('b-old')]),
    ];
    expect(ids(latestFindingsPerAgent(reviews))).toEqual(['a-new', 'b-new']);
  });

  it('ignores a newer summary review', () => {
    const reviews = [
      review('A', '2026-01-01T00:00:00Z', [finding('a-review')]),
      review('A', '2026-01-09T00:00:00Z', [finding('a-summary')], 'summary'),
    ];
    expect(ids(latestFindingsPerAgent(reviews))).toEqual(['a-review']);
  });

  it('treats agent_id null as one bucket', () => {
    const reviews = [
      review(null, '2026-01-01T00:00:00Z', [finding('n-old')]),
      review(null, '2026-01-02T00:00:00Z', [finding('n-new')]),
      review('A', '2026-01-01T00:00:00Z', [finding('a')]),
    ];
    expect(ids(latestFindingsPerAgent(reviews))).toEqual(['a', 'n-new']);
  });

  it('keeps dismissed and accepted findings', () => {
    const reviews = [
      review('A', '2026-01-01T00:00:00Z', [
        finding('d', 'src/a.ts', 1, { dismissed_at: '2026-01-02T00:00:00Z' }),
        finding('ok', 'src/a.ts', 2, { accepted_at: '2026-01-02T00:00:00Z' }),
      ]),
    ];
    expect(ids(latestFindingsPerAgent(reviews))).toEqual(['d', 'ok']);
  });

  it('does not depend on input order', () => {
    const reviews = [
      review('A', '2026-01-01T00:00:00Z', [finding('a-old')]),
      review('A', '2026-01-03T00:00:00Z', [finding('a-new')]),
      review('B', '2026-01-02T00:00:00Z', [finding('b')]),
    ];
    const forward = ids(latestFindingsPerAgent(reviews));
    const backward = ids(latestFindingsPerAgent([...reviews].reverse()));
    const shuffled = ids(latestFindingsPerAgent([reviews[1]!, reviews[2]!, reviews[0]!]));
    expect(forward).toEqual(['a-new', 'b']);
    expect(backward).toEqual(forward);
    expect(shuffled).toEqual(forward);
  });

  it('returns [] for no reviews', () => {
    expect(latestFindingsPerAgent([])).toEqual([]);
  });
});

describe('buildSmartDiff', () => {
  const ORDER = ['core', 'tests', 'wiring', 'docs', 'boilerplate'];

  it('empty files give five empty groups in order and passes SmartDiff.parse', () => {
    const result = buildSmartDiff([], []);
    expect(result.groups.map((g) => g.role)).toEqual(ORDER);
    expect(result.groups.every((g) => g.files.length === 0)).toBe(true);
    expect(result.split_suggestion).toEqual({ too_big: false, total_lines: 0, proposed_splits: [] });
    expect(() => SmartDiff.parse(result)).not.toThrow();
  });

  it('groups by role, keeps input order, sums lines, dedupes and sorts finding_lines', () => {
    const files = [
      { path: 'src/b.ts', additions: 3, deletions: 1 },
      { path: 'pnpm-lock.yaml', additions: 100, deletions: 50 },
      { path: 'src/a.ts', additions: 2, deletions: 0 },
      { path: 'src/a.test.ts', additions: 5, deletions: 5 },
      { path: 'src/index.ts', additions: 1, deletions: 1 },
      { path: 'docs/x.md', additions: 4, deletions: 0 },
    ];
    const findings = [
      finding('1', 'src/a.ts', 7),
      finding('2', 'src/a.ts', 3),
      finding('3', 'src/a.ts', 7),
      finding('4', 'not/in/pr.ts', 99),
    ];
    const result = buildSmartDiff(files, findings);

    expect(result.groups.map((g) => g.role)).toEqual(ORDER);
    const byRole = Object.fromEntries(result.groups.map((g) => [g.role, g.files]));
    expect(byRole.core!.map((f) => f.path)).toEqual(['src/b.ts', 'src/a.ts']);
    expect(byRole.tests!.map((f) => f.path)).toEqual(['src/a.test.ts']);
    expect(byRole.wiring!.map((f) => f.path)).toEqual(['src/index.ts']);
    expect(byRole.docs!.map((f) => f.path)).toEqual(['docs/x.md']);
    expect(byRole.boilerplate!.map((f) => f.path)).toEqual(['pnpm-lock.yaml']);

    expect(byRole.core!.find((f) => f.path === 'src/a.ts')!.finding_lines).toEqual([3, 7]);
    expect(byRole.core!.find((f) => f.path === 'src/b.ts')!.finding_lines).toEqual([]);
    expect(result.groups.flatMap((g) => g.files).flatMap((f) => f.finding_lines)).toEqual([3, 7]);

    expect(result.split_suggestion).toEqual({
      too_big: false,
      total_lines: 4 + 150 + 2 + 10 + 2 + 4,
      proposed_splits: [],
    });
    expect(byRole.core![0]).toMatchObject({ additions: 3, deletions: 1 });
    expect(byRole.core![0]!.pseudocode_summary).toBeUndefined();
    expect(() => SmartDiff.parse(result)).not.toThrow();
  });
});
