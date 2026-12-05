import type { BlastRadiusResponse } from '@devdigest/shared';
import { NotFoundError } from '../../platform/errors.js';
import { BFS_DEPTH, MAX_CALLERS_PER_SYMBOL } from '../repo-intel/constants.js';
import { toBlastResponse } from './helpers.js';
import type { BlastServiceDeps } from './ports.js';

/** Blast radius of a stored PR, read from the repo-intel index: no LLM call, no re-indexing. */
export class BlastService {
  constructor(private readonly deps: BlastServiceDeps) {}

  async forPull(workspaceId: string, prId: string): Promise<BlastRadiusResponse> {
    const found = await this.deps.pulls.findPull(workspaceId, prId);
    if (!found) throw new NotFoundError('Pull request not found');
    const { pull } = found;

    const stored = await this.deps.pulls.storedDetail(prId);
    const files = stored.files.length > 0 ? stored.files : (await this.deps.loadDetail(workspaceId, prId)).files;
    const paths = [...new Set(files.map((f) => f.path))];

    const intel = this.deps.repoIntel();
    const [result, state] = await Promise.all([
      intel.getBlastRadius(pull.repoId, paths),
      intel.getIndexState(pull.repoId),
    ]);

    const response = toBlastResponse(result, state, {
      limits: { max_callers_per_symbol: MAX_CALLERS_PER_SYMBOL, bfs_depth: BFS_DEPTH },
      intelEnabled: this.deps.intelEnabled,
    });

    this.deps.log.info(
      {
        event: 'blast.read',
        repoId: pull.repoId,
        files: paths.length,
        symbols: response.changed_symbols.length,
        callers: response.downstream.reduce((n, g) => n + g.callers.length, 0),
        endpoints: new Set(response.downstream.flatMap((g) => g.endpoints_affected)).size,
        crons: new Set(response.downstream.flatMap((g) => g.crons_affected)).size,
        degraded: response.degraded,
        reason: response.reason,
        source: result.degraded ? 'fallback' : 'index',
      },
      'blast.read',
    );
    return response;
  }
}
