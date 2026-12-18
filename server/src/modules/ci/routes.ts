import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import {
  AgentCiOverview,
  CiExport,
  CiExportInput,
  CiPreview,
  CiRefreshInput,
  CiRefreshResult,
  CiRun,
  CiUpdateResult,
} from '@devdigest/shared';
import { getContext } from '../_shared/context.js';
import { IdParams } from '../_shared/schemas.js';
import { CiIngestService } from './ingest-service.js';
import { CiService } from './service.js';

/**
 * Export-to-CI.
 *   GET  /agents/:id/ci          → installations + 10 latest CI runs
 *   POST /agents/:id/ci/preview  → generated files, secret status
 *   POST /agents/:id/export-ci   → open a PR (or record a zip install)
 *   POST /agents/:id/ci/update   → re-export to every installation
 *   POST /agents/:id/ci/zip      → the files as a zip
 *   GET  /ci/runs                → 100 newest CI runs of the workspace
 *   POST /ci/runs/refresh        → ingest verified workflow results from GitHub
 */

/** Routes that carry edited files (up to 64 × 100 kB of text). */
const FILES_BODY_LIMIT = 4 * 1024 * 1024;

export default async function ciRoutes(appBase: FastifyInstance) {
  const app = appBase.withTypeProvider<ZodTypeProvider>();
  const { container } = app;
  const service = new CiService({
    store: container.ciRepo,
    bundle: container.runnerBundle(),
    github: () => container.github(),
    agents: container.agentsRepo,
    skills: container.skillsRepo,
    repos: container.reposRepo,
  });
  const ingest = new CiIngestService({
    store: container.ciRepo,
    github: () => container.github(),
    repos: container.reposRepo,
    pulls: container.pullsRepo,
    log: app.log,
  });

  app.get('/agents/:id/ci', { schema: { params: IdParams, response: { 200: AgentCiOverview } } }, async (req) => {
    const { workspaceId } = await getContext(container, req);
    return service.overview(workspaceId, req.params.id);
  });

  app.post(
    '/agents/:id/ci/preview',
    { bodyLimit: FILES_BODY_LIMIT, schema: { params: IdParams, body: CiExportInput, response: { 200: CiPreview } } },
    async (req) => {
      const { workspaceId } = await getContext(container, req);
      return service.preview(workspaceId, req.params.id, req.body);
    },
  );

  app.post(
    '/agents/:id/export-ci',
    { bodyLimit: FILES_BODY_LIMIT, schema: { params: IdParams, body: CiExportInput, response: { 200: CiExport } } },
    async (req) => {
      const { workspaceId } = await getContext(container, req);
      return service.export(workspaceId, req.params.id, req.body);
    },
  );

  app.post(
    '/agents/:id/ci/update',
    { schema: { params: IdParams, response: { 200: CiUpdateResult } } },
    async (req) => {
      const { workspaceId } = await getContext(container, req);
      return service.update(workspaceId, req.params.id);
    },
  );

  app.post(
    '/agents/:id/ci/zip',
    { bodyLimit: FILES_BODY_LIMIT, schema: { params: IdParams, body: CiExportInput } },
    async (req, reply) => {
      const { workspaceId } = await getContext(container, req);
      const { bytes, filename } = await service.zip(workspaceId, req.params.id, req.body);
      return reply
        .type('application/zip')
        .header('content-disposition', `attachment; filename="${filename}"`)
        .send(Buffer.from(bytes));
    },
  );

  app.get('/ci/runs', { schema: { response: { 200: z.array(CiRun) } } }, async (req) => {
    const { workspaceId } = await getContext(container, req);
    return ingest.listRuns(workspaceId);
  });

  app.post(
    '/ci/runs/refresh',
    { schema: { body: CiRefreshInput.nullish(), response: { 200: CiRefreshResult } } },
    async (req) => {
      const { workspaceId } = await getContext(container, req);
      return ingest.refresh(workspaceId, req.body?.agent_id);
    },
  );
}
