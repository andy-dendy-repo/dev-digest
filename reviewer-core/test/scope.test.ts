/**
 * M3 Step 10 [TDD] — applyScopeFilter (spec §7).
 *
 * ASSUMED API (src/review/scope.ts, exported from src/index.ts):
 *   applyScopeFilter(findings: Finding[], intent?: { confidence: 'high'|'medium'|'low' } & Intent)
 *     -> { kept: Finding[]; filtered: Finding[] }
 *   `kept` preserves input order. `filtered` = dropped (out + not serious) + collapsed duplicates (as Finding[]).
 */
import { describe, it, expect } from 'vitest';
import type { Finding } from '@devdigest/shared';
import { applyScopeFilter } from '../src/index.js';

type Intent = NonNullable<Parameters<typeof applyScopeFilter>[1]>;

const intent = (confidence: Intent['confidence']): Intent => ({
  intent: 'Add rate limiting',
  in_scope: ['rate limit'],
  out_of_scope: ['auth'],
  confidence,
});

function f(over: Partial<Finding> & { id: string }): Finding {
  return {
    severity: 'WARNING',
    category: 'bug',
    title: 'T',
    file: 'src/a.ts',
    start_line: 1,
    end_line: 1,
    rationale: 'r',
    confidence: 0.9,
    kind: 'finding',
    ...over,
  };
}

describe('applyScopeFilter — keep/drop table', () => {
  it.each([
    ['in scope', f({ id: 'a', scope: 'in' }), true],
    ['missing scope', f({ id: 'a' }), true],
    ['null scope', f({ id: 'a', scope: null }), true],
    ['out + SUGGESTION', f({ id: 'a', scope: 'out', severity: 'SUGGESTION' }), false],
    ['out + WARNING non-security', f({ id: 'a', scope: 'out', severity: 'WARNING', category: 'perf' }), false],
    ['out + SUGGESTION security', f({ id: 'a', scope: 'out', severity: 'SUGGESTION', category: 'security' }), false],
    ['out + CRITICAL', f({ id: 'a', scope: 'out', severity: 'CRITICAL' }), true],
    ['out + CRITICAL non-security', f({ id: 'a', scope: 'out', severity: 'CRITICAL', category: 'style' }), true],
    ['out + WARNING security', f({ id: 'a', scope: 'out', severity: 'WARNING', category: 'security' }), true],
  ])('%s (confidence high)', (_name, finding, isKept) => {
    const res = applyScopeFilter([finding], intent('high'));
    expect(res.kept.length).toBe(isKept ? 1 : 0);
    expect(res.filtered.length).toBe(isKept ? 0 : 1);
  });

  it('medium confidence still filters', () => {
    const res = applyScopeFilter([f({ id: 'a', scope: 'out', severity: 'SUGGESTION' })], intent('medium'));
    expect(res.kept).toHaveLength(0);
  });

  it('no intent: everything is kept, nothing filtered', () => {
    const input = [f({ id: 'a', scope: 'out', severity: 'SUGGESTION' }), f({ id: 'b', scope: 'out', severity: 'CRITICAL' }), f({ id: 'c', scope: 'out', severity: 'CRITICAL' })];
    const res = applyScopeFilter(input);
    expect(res.kept).toEqual(input);
    expect(res.filtered).toEqual([]);
  });

  it('low confidence: everything is kept, duplicates are not collapsed either', () => {
    const input = [
      f({ id: 'a', scope: 'out', severity: 'SUGGESTION' }),
      f({ id: 'b', scope: 'out', severity: 'CRITICAL', category: 'security' }),
      f({ id: 'c', scope: 'out', severity: 'CRITICAL', category: 'security' }),
    ];
    const res = applyScopeFilter(input, intent('low'));
    expect(res.kept).toEqual(input);
    expect(res.filtered).toEqual([]);
  });
});

describe('applyScopeFilter — one signal for serious out-of-scope findings', () => {
  const key = { file: 'src/auth.ts', category: 'security' as const, title: 'Missing auth check' };

  it('collapses duplicates on (file, category, title), keeps the most severe, severity unchanged', () => {
    const input = [
      f({ id: 'w', scope: 'out', severity: 'WARNING', ...key }),
      f({ id: 'c1', scope: 'out', severity: 'CRITICAL', ...key }),
      f({ id: 'c2', scope: 'out', severity: 'CRITICAL', ...key }),
    ];
    const res = applyScopeFilter(input, intent('high'));
    expect(res.kept.map((x) => x.id)).toEqual(['c1']); // first among the most severe
    expect(res.kept[0]!.severity).toBe('CRITICAL');
    expect(res.filtered.map((x) => x.id).sort()).toEqual(['c2', 'w']);
  });

  it('first wins on equal severity, kept order follows the input order', () => {
    const input = [
      f({ id: 'x', scope: 'in', title: 'other' }),
      f({ id: 'd1', scope: 'out', severity: 'CRITICAL', ...key }),
      f({ id: 'y', scope: 'in', title: 'other2' }),
      f({ id: 'd2', scope: 'out', severity: 'CRITICAL', ...key }),
    ];
    const res = applyScopeFilter(input, intent('high'));
    expect(res.kept.map((x) => x.id)).toEqual(['x', 'd1', 'y']);
    expect(res.filtered.map((x) => x.id)).toEqual(['d2']);
  });

  it('does not collapse findings that differ in file, category or title', () => {
    const input = [
      f({ id: '1', scope: 'out', severity: 'CRITICAL', ...key }),
      f({ id: '2', scope: 'out', severity: 'CRITICAL', ...key, file: 'src/other.ts' }),
      f({ id: '3', scope: 'out', severity: 'CRITICAL', ...key, category: 'bug' }),
      f({ id: '4', scope: 'out', severity: 'CRITICAL', ...key, title: 'Another' }),
    ];
    const res = applyScopeFilter(input, intent('high'));
    expect(res.kept).toHaveLength(4);
    expect(res.filtered).toEqual([]);
  });

  it('does not collapse identical in-scope findings', () => {
    const input = [f({ id: '1', scope: 'in', ...key }), f({ id: '2', scope: 'in', ...key })];
    expect(applyScopeFilter(input, intent('high')).kept).toHaveLength(2);
  });
});
