/**
 * intent HTTP module.
 *
 *   GET  /pulls/:id/intent → PrIntentResponse (200). With no stored row it starts a
 *                            background derivation and answers `deriving`; clients poll.
 *   POST /pulls/:id/intent → re-derive (202, `deriving`); tight per-route rate limit
 *                            because every call can spend an LLM request.
 *
 * Both 404 unless the PR belongs to the caller's workspace (the service checks it).
 */
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { PrIntentResponse } from '@devdigest/shared';
import { getContext } from '../_shared/context.js';
import { IdParams } from '../_shared/schemas.js';

export default async function intentRoutes(appBase: FastifyInstance) {
  const app = appBase.withTypeProvider<ZodTypeProvider>();
  const { container } = app;

  app.get(
    '/pulls/:id/intent',
    { schema: { params: IdParams, response: { 200: PrIntentResponse } } },
    async (req) => {
      const { workspaceId } = await getContext(container, req);
      return container.intentService.get(workspaceId, req.params.id, req.log);
    },
  );

  app.post(
    '/pulls/:id/intent',
    {
      schema: { params: IdParams, response: { 202: PrIntentResponse } },
      config: { rateLimit: { max: 10, timeWindow: '1 minute' } },
    },
    async (req, reply) => {
      const { workspaceId } = await getContext(container, req);
      const intent = await container.intentService.rederive(workspaceId, req.params.id, req.log);
      reply.code(202);
      return intent;
    },
  );
}
