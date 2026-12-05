/**
 * blast HTTP module.
 *
 *   GET /pulls/:id/blast   → BlastRadiusResponse (200). Changed symbols, their callers and the
 *                            endpoints/crons behind them, read from the repo-intel index. No LLM.
 *   GET /pulls/:id/history → PrHistoryResponse (200). Merged PRs that touched the same files,
 *                            live from GitHub; GitHub trouble gives `history: []` + a reason.
 *
 * Both 404 unless the PR is in the caller's workspace. When the PR's files were never stored,
 * the detail is loaded through `PullsService.getDetail` (which persists `pr_files`).
 */
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { BlastRadiusResponse, PrHistoryResponse } from '@devdigest/shared';
import { getContext } from '../_shared/context.js';
import { IdParams } from '../_shared/schemas.js';
import { PullsService } from '../pulls/service.js';
import { BlastService } from './service.js';
import { PrHistoryService } from './history.js';

export default async function blastRoutes(appBase: FastifyInstance) {
  const app = appBase.withTypeProvider<ZodTypeProvider>();
  const { container } = app;
  const pullsService = new PullsService({
    pulls: container.pullsRepo,
    reviews: container.reviewRepo,
    costs: container.reviewRepo,
    github: () => container.github(),
    log: app.log,
  });
  const loadDetail = (workspaceId: string, prId: string) => pullsService.getDetail(workspaceId, prId);

  const blast = new BlastService({
    pulls: container.pullsRepo,
    loadDetail,
    repoIntel: () => container.repoIntel,
    log: app.log,
    intelEnabled: container.config.repoIntelEnabled,
  });
  const history = new PrHistoryService({
    pulls: container.pullsRepo,
    loadDetail,
    github: () => container.github(),
    log: app.log,
  });

  app.get(
    '/pulls/:id/blast',
    { schema: { params: IdParams, response: { 200: BlastRadiusResponse } } },
    async (req) => {
      const { workspaceId } = await getContext(container, req);
      return blast.forPull(workspaceId, req.params.id);
    },
  );

  app.get(
    '/pulls/:id/history',
    { schema: { params: IdParams, response: { 200: PrHistoryResponse } } },
    async (req) => {
      const { workspaceId } = await getContext(container, req);
      return history.forPull(workspaceId, req.params.id);
    },
  );
}
