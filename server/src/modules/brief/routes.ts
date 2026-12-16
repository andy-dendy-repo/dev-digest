/**
 * brief HTTP module (SPEC-02, PR Why + Risk Brief).
 *
 *   GET  /pulls/:id/brief → PrBriefResponse (200). The stored brief, `none`, `stale` or
 *                           `generating`; never calls a model.
 *   POST /pulls/:id/brief → generates a brief (one structured model call) and answers `ready`;
 *                           on failure an error whose `details.reason` is a BriefFailureReason.
 *                           Rate-limited to 10 new generations a minute; a request that joins a
 *                           generation already running for the PR is exempt and not counted.
 *
 * Both 404 unless the PR is in the caller's workspace. The service is built once per app here
 * (as `blast/routes.ts` does for its services), so the in-flight map is per process.
 */
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { PrBriefResponse } from '@devdigest/shared';
import { getContext } from '../_shared/context.js';
import { IdParams } from '../_shared/schemas.js';
import { BlastService } from '../blast/service.js';
import { PullsService } from '../pulls/service.js';
import { BriefService } from './service.js';

export default async function briefRoutes(appBase: FastifyInstance) {
  const app = appBase.withTypeProvider<ZodTypeProvider>();
  const { container } = app;

  const pullsService = new PullsService({
    pulls: container.pullsRepo,
    reviews: container.reviewRepo,
    costs: container.reviewRepo,
    github: () => container.github(),
    log: app.log,
  });
  const blast = new BlastService({
    pulls: container.pullsRepo,
    loadDetail: (workspaceId, prId) => pullsService.getDetail(workspaceId, prId),
    repoIntel: () => container.repoIntel,
    log: app.log,
    intelEnabled: container.config.repoIntelEnabled,
  });

  const brief = new BriefService({
    store: container.briefStore,
    pulls: container.pullsRepo,
    loadDetail: (workspaceId, prId) => pullsService.getDetailWithSource(workspaceId, prId),
    blast: (workspaceId, prId) => blast.forPull(workspaceId, prId),
    intent: { peek: (workspaceId, prId) => container.intentService.peek(workspaceId, prId) },
    agents: container.agentsRepo,
    projectContext: {
      forRun: (workspaceId, repoId, agentId) => container.projectContextService.forRun(workspaceId, repoId, agentId),
    },
    settings: container.settingsRepo,
    llm: (id) => container.llm(id),
    countTokens: (text) => container.tokenizer.count(text),
    now: () => new Date(),
  });

  app.get(
    '/pulls/:id/brief',
    { schema: { params: IdParams, response: { 200: PrBriefResponse } } },
    async (req) => {
      const { workspaceId } = await getContext(container, req);
      return brief.get(workspaceId, req.params.id, req.log);
    },
  );

  app.post(
    '/pulls/:id/brief',
    {
      schema: { params: IdParams, response: { 200: PrBriefResponse } },
      config: {
        rateLimit: {
          max: 10,
          timeWindow: '1 minute',
          // A join shares the running generation and spends nothing; only a request that starts a
          // new one counts. The id is not validated yet in `onRequest`; it is only a Map key here.
          allowList: (req) => brief.isGenerating(String((req.params as { id?: unknown }).id)),
        },
      },
    },
    async (req) => {
      const { workspaceId } = await getContext(container, req);
      return brief.generate(workspaceId, req.params.id, req.log);
    },
  );
}
