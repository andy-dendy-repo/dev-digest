import { describe, it, expect } from 'vitest';
import { groupFindings } from '../src/modules/reviews/grouping.js';

/**
 * SPEC-03 T4 (AC-22..AC-30): pure, deterministic grouping of the findings of a
 * multi-agent run's columns. No I/O, no model call.
 */

type Columns = Parameters<typeof groupFindings>[0];
type Col = Columns[number];
type Fnd = Col['findings'][number];

function f(id: string, over: Partial<Fnd> = {}): Fnd {
  return {
    id,
    severity: 'WARNING',
    category: 'bug',
    title: `Title ${id}`,
    file: 'src/a.ts',
    start_line: 10,
    end_line: 10,
    rationale: 'because',
    confidence: 0.9,
    review_id: 'rev',
    accepted_at: null,
    dismissed_at: null,
    ...over,
  };
}

function col(name: string, findings: Fnd[], over: Partial<Col> = {}): Col {
  return {
    run_id: `run-${name}`,
    agent_id: `agent-${name}`,
    agent_name: name,
    provider: 'openai',
    model: 'gpt-4.1',
    status: 'done',
    error: null,
    verdict: null,
    score: null,
    summary: null,
    duration_ms: 1000,
    cost_usd: 0.01,
    findings,
    ...over,
  } as Col;
}

describe('groupFindings', () => {
  it('groups overlapping and adjacent (gap 1) findings, but not a gap of 2; every original stays attributed', () => {
    const overlap = groupFindings([
      col('A', [f('f-a', { start_line: 10, end_line: 14 })]),
      col('B', [f('f-b', { start_line: 12, end_line: 12 })]),
    ]);
    expect(overlap).toHaveLength(1);
    expect(overlap[0]!.members).toEqual(
      expect.arrayContaining([
        { finding_id: 'f-a', run_id: 'run-A', agent_id: 'agent-A' },
        { finding_id: 'f-b', run_id: 'run-B', agent_id: 'agent-B' },
      ]),
    );
    expect(overlap[0]!.members).toHaveLength(2);

    // a ends at 10, b starts at 11 → adjacent → same group
    const adjacent = groupFindings([
      col('A', [f('f-a', { start_line: 10, end_line: 10 })]),
      col('B', [f('f-b', { start_line: 11, end_line: 11 })]),
    ]);
    expect(adjacent).toHaveLength(1);

    // b starts at 12 → one line between → separate
    const gap = groupFindings([
      col('A', [f('f-a', { start_line: 10, end_line: 10 })]),
      col('B', [f('f-b', { start_line: 12, end_line: 12 })]),
    ]);
    expect(gap).toHaveLength(2);
  });

  it('needs the same file, and the same category or similar titles', () => {
    // different file → separate even with identical category and title
    expect(
      groupFindings([
        col('A', [f('f-a', { file: 'src/a.ts', title: 'Null deref' })]),
        col('B', [f('f-b', { file: 'src/b.ts', title: 'Null deref' })]),
      ]),
    ).toHaveLength(2);

    // same file, adjacent lines, different category, unrelated titles → separate
    expect(
      groupFindings([
        col('A', [f('f-a', { category: 'bug', title: 'Off by one in loop' })]),
        col('B', [f('f-b', { category: 'style', title: 'Rename variable' })]),
      ]),
    ).toHaveLength(2);

    // different category but title Jaccard >= 0.5 → grouped
    expect(
      groupFindings([
        col('A', [f('f-a', { category: 'bug', title: 'Missing null check on user' })]),
        col('B', [f('f-b', { category: 'security', title: 'Missing null check for user' })]),
      ]),
    ).toHaveLength(1);

    // same category with unrelated titles → grouped (category alone is enough)
    expect(
      groupFindings([
        col('A', [f('f-a', { category: 'perf', title: 'Slow query' })]),
        col('B', [f('f-b', { category: 'perf', title: 'Allocation in hot loop' })]),
      ]),
    ).toHaveLength(1);
  });

  it('joins a finding to a group when it matches any member (transitive chain)', () => {
    const groups = groupFindings([
      col('A', [f('f-1', { start_line: 1, end_line: 5 })]),
      col('B', [f('f-2', { start_line: 6, end_line: 10 })]),
      col('C', [f('f-3', { start_line: 11, end_line: 15 })]),
    ]);
    // f-1 and f-3 are far apart but both match f-2
    expect(groups).toHaveLength(1);
    expect(groups[0]!.members.map((m) => m.finding_id).sort()).toEqual(['f-1', 'f-2', 'f-3']);
  });

  it('group id is the smallest member finding id, line the smallest start line, title the most severe finding (tie: agent A–Z)', () => {
    const groups = groupFindings([
      col('Alpha', [f('f-09', { severity: 'WARNING', title: 'Alpha title', start_line: 20, end_line: 22 })]),
      col('Beta', [f('f-03', { severity: 'CRITICAL', title: 'Beta critical title', start_line: 18, end_line: 21 })]),
      col('Gamma', [f('f-05', { severity: 'CRITICAL', title: 'Gamma critical title', start_line: 21, end_line: 21 })]),
    ]);
    expect(groups).toHaveLength(1);
    const g = groups[0]!;
    expect(g.id).toBe('f-03');
    expect(g.line).toBe(18);
    expect(g.file).toBe('src/a.ts');
    // Beta and Gamma tie on CRITICAL → Beta comes first by name
    expect(g.title).toBe('Beta critical title');
  });

  it('one take per column in column order: max severity with the most severe title as note; the same agent twice is one take', () => {
    const groups = groupFindings([
      col('Alpha', [
        f('f-1', { severity: 'SUGGESTION', title: 'Minor note' }),
        f('f-2', { severity: 'CRITICAL', title: 'Big problem' }),
      ]),
      col('Beta', [f('f-3', { severity: 'WARNING', title: 'Medium problem' })]),
    ]);
    expect(groups).toHaveLength(1);
    expect(groups[0]!.members).toHaveLength(3);
    expect(groups[0]!.takes).toEqual([
      { run_id: 'run-Alpha', agent_name: 'Alpha', take: 'CRITICAL', note: 'Big problem' },
      { run_id: 'run-Beta', agent_name: 'Beta', take: 'WARNING', note: 'Medium problem' },
    ]);
  });

  it('cuts a take note at 120 characters but keeps the group title whole', () => {
    const long = 'x'.repeat(130);
    const groups = groupFindings([
      col('A', [f('f-1', { title: long })]),
      col('B', [f('f-2', { title: long })]),
    ]);
    expect(groups[0]!.takes[0]!.note).toBe('x'.repeat(120));
    expect(groups[0]!.title).toBe(long);
  });

  it('conflict: differing severities → conflict; all agree → no conflict; a finished agent that did not flag → did_not_flag and conflict', () => {
    const differ = groupFindings([
      col('A', [f('f-1', { severity: 'CRITICAL' })]),
      col('B', [f('f-2', { severity: 'WARNING' })]),
    ]);
    expect(differ[0]!.conflict).toBe(true);

    const agree = groupFindings([
      col('A', [f('f-1', { severity: 'WARNING' })]),
      col('B', [f('f-2', { severity: 'WARNING' })]),
    ]);
    expect(agree[0]!.conflict).toBe(false);

    const missing = groupFindings([
      col('A', [f('f-1', { severity: 'WARNING' })]),
      col('B', [f('f-2', { severity: 'WARNING' })]),
      col('C', []),
    ]);
    expect(missing[0]!.conflict).toBe(true);
    expect(missing[0]!.takes.find((t) => t.run_id === 'run-C')).toEqual({
      run_id: 'run-C',
      agent_name: 'C',
      take: 'did_not_flag',
      note: null,
    });
  });

  it('a failed, cancelled or running agent gives no_result, never a conflict, and its findings are ignored', () => {
    const groups = groupFindings([
      col('A', [f('f-1', { severity: 'WARNING' })]),
      col('B', [f('f-2', { severity: 'WARNING' })]),
      col('C', [f('f-ghost')], { status: 'failed', error: 'boom' }),
      col('D', [], { status: 'cancelled' }),
      col('E', [], { status: 'running' }),
    ]);
    expect(groups).toHaveLength(1);
    const g = groups[0]!;
    expect(g.conflict).toBe(false);
    expect(g.members.map((m) => m.finding_id).sort()).toEqual(['f-1', 'f-2']);
    expect(g.takes.filter((t) => t.take === 'no_result').map((t) => t.run_id)).toEqual([
      'run-C',
      'run-D',
      'run-E',
    ]);
    expect(g.takes.filter((t) => t.take === 'no_result').every((t) => t.note === null)).toBe(true);
  });

  it('a lone finding forms its own group; no done findings gives no groups', () => {
    const lone = groupFindings([col('A', [f('f-1')]), col('B', [])]);
    expect(lone).toHaveLength(1);
    expect(lone[0]!.members).toHaveLength(1);
    expect(groupFindings([col('A', []), col('B', [], { status: 'failed' })])).toEqual([]);
  });

  it('orders groups: conflicts first, then severity, then file, then line, then id', () => {
    const groups = groupFindings([
      col('A', [
        // agreeing groups (B flags the same places with the same severity)
        f('f-10', { file: 'b.ts', start_line: 5, end_line: 5, severity: 'WARNING', category: 'perf' }),
        f('f-11', { file: 'a.ts', start_line: 50, end_line: 50, severity: 'WARNING', category: 'style', title: 'Alpha' }),
        f('f-12', { file: 'a.ts', start_line: 5, end_line: 5, severity: 'WARNING', category: 'test', title: 'Zulu' }),
        f('f-13', { file: 'c.ts', start_line: 1, end_line: 1, severity: 'CRITICAL', category: 'security', title: 'Omega' }),
        // conflict group: only A flags it, B finished without it
        f('f-90', { file: 'z.ts', start_line: 1, end_line: 1, severity: 'SUGGESTION', category: 'style', title: 'Quux' }),
      ]),
      col('B', [
        f('f-20', { file: 'b.ts', start_line: 5, end_line: 5, severity: 'WARNING', category: 'perf' }),
        f('f-21', { file: 'a.ts', start_line: 50, end_line: 50, severity: 'WARNING', category: 'style', title: 'Alpha' }),
        f('f-22', { file: 'a.ts', start_line: 5, end_line: 5, severity: 'WARNING', category: 'test', title: 'Zulu' }),
        f('f-23', { file: 'c.ts', start_line: 1, end_line: 1, severity: 'CRITICAL', category: 'security', title: 'Omega' }),
      ]),
    ]);
    expect(groups.map((g) => [g.file, g.line, g.conflict])).toEqual([
      ['z.ts', 1, true], // the only conflict, first although it is a SUGGESTION
      ['c.ts', 1, false], // CRITICAL before WARNING
      ['a.ts', 5, false], // WARNING: file then line
      ['a.ts', 50, false],
      ['b.ts', 5, false],
    ]);
  });
});
