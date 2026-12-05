import { describe, it, expect } from 'vitest';
import { BlastRadiusResponse } from '@devdigest/shared';
import {
  blastSummary,
  groupDownstream,
  resolveDegradation,
  toBlastResponse,
} from '../src/modules/blast/helpers.js';
import type { BlastCallerRow, BlastResult, IndexState } from '../src/modules/repo-intel/types.js';

const LIMITS = { max_callers_per_symbol: 20, bfs_depth: 2 };

function caller(over: Partial<BlastCallerRow> & Pick<BlastCallerRow, 'file' | 'viaSymbol'>): BlastCallerRow {
  return { symbol: 'fn', line: 1, rank: 0.5, ...over };
}

function state(over: Partial<IndexState> = {}): IndexState {
  return {
    repoId: 'r1',
    status: 'full',
    filesIndexed: 10,
    filesSkipped: 0,
    durationMs: 1,
    lastIndexedSha: 'abc123',
    indexerVersion: 2,
    updatedAt: new Date(0),
    ...over,
  };
}

function result(over: Partial<BlastResult> = {}): BlastResult {
  return {
    changedSymbols: [
      { file: 'src/a.ts', name: 'alpha', kind: 'function' },
      { file: 'src/b.ts', name: 'beta', kind: 'function' },
    ],
    callers: [],
    impactedEndpoints: [],
    degraded: false,
    ...over,
  };
}

describe('groupDownstream', () => {
  it('groups callers by viaSymbol and maps them to contract callers', () => {
    const groups = groupDownstream(
      result({
        callers: [
          caller({ file: 'src/x.ts', viaSymbol: 'alpha', symbol: 'xfn', line: 4 }),
          caller({ file: 'src/y.ts', viaSymbol: 'beta', symbol: 'yfn', line: 9 }),
        ],
      }),
      20,
    );
    expect(groups.map((g) => g.symbol).sort()).toEqual(['alpha', 'beta']);
    const alpha = groups.find((g) => g.symbol === 'alpha')!;
    expect(alpha.callers).toEqual([{ name: 'xfn', file: 'src/x.ts', line: 4 }]);
  });

  it('drops callers in the declaring file and removes groups left empty', () => {
    const groups = groupDownstream(
      result({
        callers: [
          caller({ file: 'src/a.ts', viaSymbol: 'alpha' }),
          caller({ file: 'src/x.ts', viaSymbol: 'beta' }),
        ],
      }),
      20,
    );
    expect(groups.map((g) => g.symbol)).toEqual(['beta']);
  });

  it('excludes every declaring file when two changed files declare the same name', () => {
    const groups = groupDownstream(
      result({
        changedSymbols: [
          { file: 'src/a.ts', name: 'dup', kind: 'function' },
          { file: 'src/b.ts', name: 'dup', kind: 'function' },
        ],
        callers: [
          caller({ file: 'src/a.ts', viaSymbol: 'dup' }),
          caller({ file: 'src/b.ts', viaSymbol: 'dup' }),
          caller({ file: 'src/c.ts', viaSymbol: 'dup' }),
        ],
      }),
      20,
    );
    expect(groups).toHaveLength(1);
    expect(groups[0]!.callers.map((c) => c.file)).toEqual(['src/c.ts']);
  });

  it('unions endpoints and crons over kept caller files, sorted; [] without factsByFile', () => {
    const callers = [
      caller({ file: 'src/x.ts', viaSymbol: 'alpha', line: 1 }),
      caller({ file: 'src/y.ts', viaSymbol: 'alpha', line: 2 }),
    ];
    const withFacts = groupDownstream(
      result({
        callers,
        factsByFile: {
          'src/x.ts': { endpoints: ['POST /b', 'GET /a'], crons: ['0 * * * *'] },
          'src/y.ts': { endpoints: ['GET /a'], crons: [] },
          'src/dropped.ts': { endpoints: ['GET /nope'], crons: ['nope'] },
        },
      }),
      20,
    );
    expect(withFacts[0]!.endpoints_affected).toEqual(['GET /a', 'POST /b']);
    expect(withFacts[0]!.crons_affected).toEqual(['0 * * * *']);

    const without = groupDownstream(result({ callers }), 20);
    expect(without[0]!.endpoints_affected).toEqual([]);
    expect(without[0]!.crons_affected).toEqual([]);
  });

  it('orders groups by rank, then caller count, then symbol; callers by rank, file, line', () => {
    const groups = groupDownstream(
      result({
        changedSymbols: [
          { file: 'src/a.ts', name: 'alpha', kind: 'function' },
          { file: 'src/a.ts', name: 'beta', kind: 'function' },
          { file: 'src/a.ts', name: 'gamma', kind: 'function' },
          { file: 'src/a.ts', name: 'delta', kind: 'function' },
        ],
        callers: [
          // rank 0 ties (fallback): count decides, then name
          caller({ file: 'src/1.ts', viaSymbol: 'alpha', rank: 0 }),
          caller({ file: 'src/2.ts', viaSymbol: 'beta', rank: 0 }),
          caller({ file: 'src/3.ts', viaSymbol: 'beta', rank: 0, line: 2 }),
          caller({ file: 'src/4.ts', viaSymbol: 'delta', rank: 0 }),
          // higher rank first
          caller({ file: 'src/5.ts', viaSymbol: 'gamma', rank: 0.8 }),
          caller({ file: 'src/z.ts', viaSymbol: 'gamma', rank: 0.2, line: 1 }),
          caller({ file: 'src/b.ts', viaSymbol: 'gamma', rank: 0.2, line: 7 }),
          caller({ file: 'src/b.ts', viaSymbol: 'gamma', rank: 0.2, line: 3, symbol: 'other' }),
        ],
      }),
      20,
    );
    expect(groups.map((g) => g.symbol)).toEqual(['gamma', 'beta', 'alpha', 'delta']);
    expect(groups[0]!.rank).toBe(0.8);
    expect(groups[0]!.callers.map((c) => `${c.file}:${c.line}`)).toEqual([
      'src/5.ts:1',
      'src/b.ts:3',
      'src/b.ts:7',
      'src/z.ts:1',
    ]);
  });

  it('dedupes callers on file:line:name', () => {
    const groups = groupDownstream(
      result({
        callers: [
          caller({ file: 'src/x.ts', viaSymbol: 'alpha', line: 3, symbol: 'f' }),
          caller({ file: 'src/x.ts', viaSymbol: 'alpha', line: 3, symbol: 'f' }),
        ],
      }),
      20,
    );
    expect(groups[0]!.callers).toHaveLength(1);
  });

  it('sets truncated exactly when the raw caller count reaches the cap (before the drop)', () => {
    const mk = (n: number): BlastCallerRow[] =>
      Array.from({ length: n }, (_, i) => caller({ file: `src/c${i}.ts`, viaSymbol: 'alpha' }));
    expect(groupDownstream(result({ callers: mk(19) }), 20)[0]!.truncated).toBe(false);
    expect(groupDownstream(result({ callers: mk(20) }), 20)[0]!.truncated).toBe(true);
    // 19 kept + 1 declaring-file caller: raw count is 20, so still truncated
    const withDecl = [...mk(19), caller({ file: 'src/a.ts', viaSymbol: 'alpha' })];
    const g = groupDownstream(result({ callers: withDecl }), 20)[0]!;
    expect(g.callers).toHaveLength(19);
    expect(g.truncated).toBe(true);
  });
});

describe('blastSummary', () => {
  it.each([
    [{ symbols: 0, callers: 0, endpoints: 0, crons: 0 }, '0 changed symbols · 0 callers · 0 endpoints · 0 crons'],
    [{ symbols: 1, callers: 1, endpoints: 1, crons: 1 }, '1 changed symbol · 1 caller · 1 endpoint · 1 cron'],
    [{ symbols: 3, callers: 12, endpoints: 2, crons: 4 }, '3 changed symbols · 12 callers · 2 endpoints · 4 crons'],
  ])('renders %j', (counts, expected) => {
    expect(blastSummary(counts)).toBe(expected);
  });
});

describe('resolveDegradation', () => {
  it.each([
    ['flag off', result({ degraded: true, reason: 'no_data' }), state(), false, { degraded: true, reason: 'flag_off' }],
    [
      'fallback with a state reason',
      result({ degraded: true, reason: 'no_data' }),
      state({ degraded: true, degradedReason: 'repo_too_large' }),
      true,
      { degraded: true, reason: 'repo_too_large' },
    ],
    ['fallback without a state reason', result({ degraded: true, reason: 'no_data' }), state(), true, { degraded: true, reason: 'no_data' }],
    ['fallback with no reason anywhere', result({ degraded: true }), state(), true, { degraded: true, reason: 'no_data' }],
    ['partial index', result(), state({ status: 'partial' }), true, { degraded: true, reason: 'index_partial' }],
    ['full index', result(), state(), true, { degraded: false, reason: null }],
  ] as const)('%s', (_name, res, st, enabled, expected) => {
    expect(resolveDegradation(res, st, enabled)).toEqual(expected);
  });
});

describe('toBlastResponse', () => {
  it('builds a response that satisfies the contract, with counts from unique endpoints/crons', () => {
    const res = result({
      callers: [
        caller({ file: 'src/x.ts', viaSymbol: 'alpha', line: 2 }),
        caller({ file: 'src/y.ts', viaSymbol: 'beta', line: 3 }),
        caller({ file: 'src/b.ts', viaSymbol: 'beta', line: 3 }),
      ],
      factsByFile: {
        'src/x.ts': { endpoints: ['GET /a'], crons: ['daily'] },
        'src/y.ts': { endpoints: ['GET /a'], crons: [] },
      },
    });
    const out = toBlastResponse(res, state(), { limits: LIMITS, intelEnabled: true });
    expect(BlastRadiusResponse.parse(out)).toEqual(out);
    expect(out.summary).toBe('2 changed symbols · 2 callers · 1 endpoint · 1 cron');
    expect(out.changed_symbols.map((s) => s.name)).toEqual(['alpha', 'beta']);
    expect(out.limits).toEqual(LIMITS);
    expect(out.degraded).toBe(false);
    expect(out.reason).toBeNull();
    expect(out.indexed_sha).toBe('abc123');
  });

  it("maps an empty lastIndexedSha to null", () => {
    const out = toBlastResponse(result(), state({ lastIndexedSha: '' }), {
      limits: LIMITS,
      intelEnabled: true,
    });
    expect(out.indexed_sha).toBeNull();
    expect(BlastRadiusResponse.safeParse(out).success).toBe(true);
  });
});
