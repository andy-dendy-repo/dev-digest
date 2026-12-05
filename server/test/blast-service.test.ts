import { describe, it, expect, vi } from 'vitest';
import { BlastRadiusResponse } from '@devdigest/shared';
import type { PrFile } from '@devdigest/shared';
import { NotFoundError } from '../src/platform/errors.js';
import { BlastService } from '../src/modules/blast/service.js';
import type { BlastServiceDeps } from '../src/modules/blast/ports.js';
import type { PullRecord } from '../src/modules/pulls/ports.js';
import type { BlastResult, IndexState } from '../src/modules/repo-intel/types.js';

/** Hermetic use-case test: BlastService over in-memory fakes of its ports. */

const WS = 'ws-1';
const PR = 'pr-1';

const pull = { id: PR, repoId: 'repo-1', number: 7 } as unknown as PullRecord;
const file = (path: string): PrFile => ({ path, additions: 1, deletions: 1 });

const indexState: IndexState = {
  repoId: 'repo-1',
  status: 'full',
  filesIndexed: 3,
  filesSkipped: 0,
  durationMs: 1,
  lastIndexedSha: 'sha1',
  indexerVersion: 2,
  updatedAt: new Date(0),
};

const indexResult: BlastResult = {
  changedSymbols: [{ file: 'src/a.ts', name: 'alpha', kind: 'function' }],
  callers: [{ file: 'src/x.ts', symbol: 'xfn', viaSymbol: 'alpha', line: 3, rank: 0.4 }],
  impactedEndpoints: ['GET /a'],
  factsByFile: { 'src/x.ts': { endpoints: ['GET /a'], crons: ['daily'] } },
  degraded: false,
};

function build(over: {
  found?: boolean;
  stored?: PrFile[];
  loaded?: PrFile[];
  result?: BlastResult;
  state?: IndexState;
}) {
  const getBlastRadius = vi.fn(async () => over.result ?? indexResult);
  const getIndexState = vi.fn(async () => over.state ?? indexState);
  const loadDetail = vi.fn(async () => ({ files: over.loaded ?? [] }));
  const log = { info: vi.fn(), warn: vi.fn() };
  const deps: BlastServiceDeps = {
    pulls: {
      findPull: async () => (over.found === false ? null : { pull, repo: null }),
      storedDetail: async () => ({ files: over.stored ?? [], commits: [] }),
    },
    loadDetail,
    repoIntel: () => ({ getBlastRadius, getIndexState }),
    log,
    intelEnabled: true,
  };
  return { svc: new BlastService(deps), getBlastRadius, getIndexState, loadDetail, log };
}

describe('BlastService.forPull', () => {
  it('404s a PR outside the workspace and never calls the facade', async () => {
    const t = build({ found: false });
    await expect(t.svc.forPull(WS, PR)).rejects.toBeInstanceOf(NotFoundError);
    expect(t.getBlastRadius).not.toHaveBeenCalled();
    expect(t.loadDetail).not.toHaveBeenCalled();
  });

  it('uses stored files without loading the detail; facade called once with deduped paths', async () => {
    const t = build({ stored: [file('src/a.ts'), file('src/a.ts'), file('src/b.ts')] });
    const out = await t.svc.forPull(WS, PR);
    expect(t.loadDetail).not.toHaveBeenCalled();
    expect(t.getBlastRadius).toHaveBeenCalledTimes(1);
    expect(t.getBlastRadius).toHaveBeenCalledWith('repo-1', ['src/a.ts', 'src/b.ts']);
    expect(t.getIndexState).toHaveBeenCalledTimes(1);
    expect(BlastRadiusResponse.parse(out)).toEqual(out);
    expect(out.downstream[0]!.endpoints_affected).toEqual(['GET /a']);
  });

  it('loads the PR detail once when no files are stored', async () => {
    const t = build({ stored: [], loaded: [file('src/c.ts')] });
    await t.svc.forPull(WS, PR);
    expect(t.loadDetail).toHaveBeenCalledTimes(1);
    expect(t.loadDetail).toHaveBeenCalledWith(WS, PR);
    expect(t.getBlastRadius).toHaveBeenCalledWith('repo-1', ['src/c.ts']);
  });

  it('logs one blast.read line: index source for an index result, fallback otherwise', async () => {
    const a = build({ stored: [file('src/a.ts')] });
    await a.svc.forPull(WS, PR);
    expect(a.log.info).toHaveBeenCalledTimes(1);
    expect(a.log.info).toHaveBeenCalledWith(
      expect.objectContaining({
        event: 'blast.read',
        repoId: 'repo-1',
        files: 1,
        symbols: 1,
        callers: 1,
        endpoints: 1,
        crons: 1,
        degraded: false,
        reason: null,
        source: 'index',
      }),
      'blast.read',
    );

    const b = build({
      stored: [file('src/a.ts')],
      result: { ...indexResult, factsByFile: undefined, degraded: true, reason: 'no_data' },
    });
    await b.svc.forPull(WS, PR);
    expect(b.log.info).toHaveBeenCalledWith(
      expect.objectContaining({ source: 'fallback', degraded: true, reason: 'no_data' }),
      'blast.read',
    );
  });
});
