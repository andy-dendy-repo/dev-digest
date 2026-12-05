import { describe, it, expect } from 'vitest';
import { BlastRadiusQuery } from '../src/modules/repo-intel/blast.js';
import { MAX_CALLERS_PER_SYMBOL } from '../src/modules/repo-intel/constants.js';
import type { RepoIntelStore } from '../src/modules/repo-intel/ports.js';

/**
 * M4 — the per-symbol caller cap. One hot symbol must not push every other
 * symbol's callers out of the result (both the persistent and fallback paths).
 */

function persistentQuery(): BlastRadiusQuery {
  const callers = [
    // Reversed (lowest rank first), so the result order depends on the facade's sort.
    ...Array.from({ length: 25 }, (_, i) => ({
      fromPath: `src/a-caller-${i}.ts`,
      toSymbol: 'hot',
      line: 10 + i,
      rank: 0.9 - i * 0.001,
    })).reverse(),
    ...Array.from({ length: 3 }, (_, i) => ({
      fromPath: `src/b-caller-${i}.ts`,
      toSymbol: 'cold',
      line: 5,
      rank: 0.1,
    })),
  ];
  const store = {
    tryGetIndexState: async () => ({ status: 'full' }),
    getSymbolRows: async (_repo: string, paths: string[]) =>
      paths.includes('src/decl.ts')
        ? [
            { path: 'src/decl.ts', name: 'hot', kind: 'function', line: 1, endLine: 5, exported: true, signature: null },
            { path: 'src/decl.ts', name: 'cold', kind: 'function', line: 6, endLine: 9, exported: true, signature: null },
          ]
        : [],
    getResolvedCallers: async () => callers,
    getFileFacts: async () => [],
  } as unknown as RepoIntelStore;
  return new BlastRadiusQuery({
    store,
    codeIndex: { symbols: async () => [], references: async () => [] },
    clone: { readFile: async () => null },
    enabled: true,
  });
}

describe('BlastRadiusQuery — per-symbol caller cap', () => {
  it('persistent: caps each symbol separately, in rank order', async () => {
    const res = await persistentQuery().getBlastRadius('r1', ['src/decl.ts']);
    const hot = res.callers.filter((c) => c.viaSymbol === 'hot');
    const cold = res.callers.filter((c) => c.viaSymbol === 'cold');
    expect(hot).toHaveLength(MAX_CALLERS_PER_SYMBOL);
    expect(cold).toHaveLength(3);
    expect(hot.map((c) => c.rank)).toEqual([...hot.map((c) => c.rank)].sort((a, b) => b - a));
    expect(hot[0]!.file).toBe('src/a-caller-0.ts');
    expect(hot.at(-1)!.file).toBe(`src/a-caller-${MAX_CALLERS_PER_SYMBOL - 1}.ts`);
  });

  it('fallback: caps one symbol at MAX_CALLERS_PER_SYMBOL', async () => {
    const store = {
      tryGetIndexState: async () => null,
      getRepoBasics: async () => ({
        id: 'r1', owner: 'a', name: 'b', defaultBranch: 'main', clonePath: '/tmp/x',
      }),
    } as unknown as RepoIntelStore;
    const q = new BlastRadiusQuery({
      store,
      codeIndex: {
        symbols: async () => [{ path: 'src/decl.ts', name: 'hot', kind: 'function', line: 1 }],
        references: async () =>
          Array.from({ length: 25 }, (_, i) => ({
            fromPath: `src/c-${i}.ts`,
            toSymbol: 'hot',
            line: 3,
          })),
      },
      clone: { readFile: async () => null },
      enabled: false,
    });
    const res = await q.getBlastRadius('r1', ['src/decl.ts']);
    expect(res.degraded).toBe(true);
    expect(res.callers).toHaveLength(MAX_CALLERS_PER_SYMBOL);
  });
});
