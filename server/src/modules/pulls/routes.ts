import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { PrCommentInput, PrDetail, PrMeta, PrReviewComment } from '@devdigest/shared';
import { getContext } from '../_shared/context.js';
import { IdParams } from '../_shared/schemas.js';
import { ListPullsQuery } from './domain.js';
import { PullsService } from './service.js';

/**
 * F1 — pulls module. Transport only; the use cases live in PullsService.
 *   GET  /repos/:id/pulls     → list PRs for a repo (synced from GitHub when
 *                               possible, persisted, with score/findings/cost);
 *                               ?status, ?page, ?per_page; total in x-total-count
 *   GET  /pulls/:id           → full PR detail (diff/files, commits, body)
 *   GET  /pulls/:id/comments  → inline review comments (live from GitHub)
 *   POST /pulls/:id/comments  → post an inline review comment to GitHub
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
    { schema: { params: IdParams, querystring: ListPullsQuery, response: { 200: z.array(PrMeta) } } },
    async (req, reply) => {
      const { workspaceId } = await getContext(container, req);
      const page = await pulls.listPage(workspaceId, req.params.id, req.query);
      reply.header('x-total-count', page.total);
      return page.items;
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
