import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import {
  ContextAttachments,
  ProjectContextDocumentContent,
  ProjectContextListing,
} from '@devdigest/shared';
import { getContext } from '../_shared/context.js';
import { IdParams } from '../_shared/schemas.js';
import { SetContextAttachmentsBody } from './domain.js';

const DocumentQuery = z.object({ path: z.string().min(1).max(512) });

/**
 * Project Context (SPEC-01):
 *   GET /repos/:id/context                → listing of the repo's documents (rescans each call)
 *   GET /repos/:id/context/document?path= → one document's content
 *   GET|PUT /agents/:id/context           → ordered document paths attached to an agent
 *   GET|PUT /skills/:id/context           → ordered document paths attached to a skill
 * Everything is workspace-scoped; the service owns validation and ownership checks.
 */
export default async function projectContextRoutes(appBase: FastifyInstance) {
  const app = appBase.withTypeProvider<ZodTypeProvider>();
  const { container } = app;
  const service = container.projectContextService;

  app.get(
    '/repos/:id/context',
    { schema: { params: IdParams, response: { 200: ProjectContextListing } } },
    async (req) => {
      const { workspaceId } = await getContext(container, req);
      return service.list(workspaceId, req.params.id);
    },
  );

  app.get(
    '/repos/:id/context/document',
    {
      schema: {
        params: IdParams,
        querystring: DocumentQuery,
        response: { 200: ProjectContextDocumentContent },
      },
    },
    async (req) => {
      const { workspaceId } = await getContext(container, req);
      return service.document(workspaceId, req.params.id, req.query.path);
    },
  );

  app.get(
    '/agents/:id/context',
    { schema: { params: IdParams, response: { 200: ContextAttachments } } },
    async (req) => {
      const { workspaceId } = await getContext(container, req);
      return service.getAgentPaths(workspaceId, req.params.id);
    },
  );

  app.put(
    '/agents/:id/context',
    {
      schema: { params: IdParams, body: SetContextAttachmentsBody, response: { 200: ContextAttachments } },
    },
    async (req) => {
      const { workspaceId } = await getContext(container, req);
      return service.setAgentPaths(workspaceId, req.params.id, req.body.paths);
    },
  );

  app.get(
    '/skills/:id/context',
    { schema: { params: IdParams, response: { 200: ContextAttachments } } },
    async (req) => {
      const { workspaceId } = await getContext(container, req);
      return service.getSkillPaths(workspaceId, req.params.id);
    },
  );

  app.put(
    '/skills/:id/context',
    {
      schema: { params: IdParams, body: SetContextAttachmentsBody, response: { 200: ContextAttachments } },
    },
    async (req) => {
      const { workspaceId } = await getContext(container, req);
      return service.setSkillPaths(workspaceId, req.params.id, req.body.paths);
    },
  );
}
