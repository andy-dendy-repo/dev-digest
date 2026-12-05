import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { PrCommentInput, PrDetail, PrMeta, PrReviewComment } from '@devdigest/shared';
import { getContext } from '../_shared/context.js';
import { IdParams } from '../_shared/schemas.js';
import { RepoPullParams } from './domain.js';
import { PullsService } from './service.js';

/**
 * F1 — pulls module. Transport only; the use cases live in PullsService.
 *   GET  /repos/:id/pulls         → list PRs for a repo (synced from GitHub when
 *                                   possible, persisted, with score/findings/cost)
 *   GET  /repos/:id/pulls/:number → one stored PR by its GitHub number (no sync)
 *   GET  /pulls/:id               → full PR detail (diff/files, commits, body)
 *   GET  /pulls/:id/comments      → inline review comments (live from GitHub)
 *   POST /pulls/:id/comments      → post an inline review comment to GitHub
 */
export default async function pullsRoutes(appBase: FastifyInstance) {
  const app = appBase.withTypeProvider<ZodTypeProvider>();
  const { container } = app;
  const pulls = new PullsService({
    pulls: container.pullsRepo,
    reviews: container.reviewRepo,
    costs: container.reviewRepo,
    github: () => container.github(),
    log: app.log,
  });

  app.get(
    '/repos/:id/pulls',
    { schema: { params: IdParams, response: { 200: z.array(PrMeta) } } },
    async (req) => {
      const { workspaceId } = await getContext(container, req);
      return pulls.listForRepo(workspaceId, req.params.id);
    },
  );

  // Keep the param named `:id`: find-my-way refuses two different parameter
  // names in the same position, and `/repos/:id/pulls` is already registered.
  app.get(
    '/repos/:id/pulls/:number',
    { schema: { params: RepoPullParams, response: { 200: PrMeta } } },
    async (req) => {
      const { workspaceId } = await getContext(container, req);
      return pulls.getByNumber(workspaceId, req.params.id, req.params.number);
    },
  );

  app.get('/pulls/:id', { schema: { params: IdParams, response: { 200: PrDetail } } }, async (req) => {
    const { workspaceId } = await getContext(container, req);
    return pulls.getDetail(workspaceId, req.params.id);
  });

  app.get(
    '/pulls/:id/comments',
    { schema: { params: IdParams, response: { 200: z.array(PrReviewComment) } } },
    async (req) => {
      const { workspaceId } = await getContext(container, req);
      return pulls.listComments(workspaceId, req.params.id);
    },
  );

  app.post(
    '/pulls/:id/comments',
    { schema: { params: IdParams, body: PrCommentInput, response: { 200: PrReviewComment } } },
    async (req) => {
      const { workspaceId } = await getContext(container, req);
      return pulls.createComment(workspaceId, req.params.id, req.body);
    },
  );
}
