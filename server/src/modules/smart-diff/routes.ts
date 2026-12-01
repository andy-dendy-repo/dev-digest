/**
 * smart-diff HTTP module.
 *
 *   GET /pulls/:id/smart-diff → SmartDiffResponse (200). Files grouped by role with the lines
 *                               that carry findings. 404 unless the PR is in the caller's
 *                               workspace. Reads stored rows only: no GitHub, no LLM.
 */
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { SmartDiffResponse } from '@devdigest/shared';
import { getContext } from '../_shared/context.js';
import { IdParams } from '../_shared/schemas.js';
import { SmartDiffService } from './service.js';

export default async function smartDiffRoutes(appBase: FastifyInstance) {
  const app = appBase.withTypeProvider<ZodTypeProvider>();
  const { container } = app;
  const smartDiff = new SmartDiffService({
    pulls: container.pullsRepo,
    reviews: container.reviewRepo,
  });

  app.get(
    '/pulls/:id/smart-diff',
    { schema: { params: IdParams, response: { 200: SmartDiffResponse } } },
    async (req) => {
      const { workspaceId } = await getContext(container, req);
      return smartDiff.forPull(workspaceId, req.params.id);
    },
  );
}
