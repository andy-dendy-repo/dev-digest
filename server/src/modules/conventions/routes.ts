import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import {
  ConventionCandidate,
  ConventionExtractResult,
  ConventionSkillDraft,
  ConventionsView,
  Skill,
} from '@devdigest/shared';
import { getContext } from '../_shared/context.js';
import { IdParams } from '../_shared/schemas.js';
import { SkillsService } from '../skills/service.js';
import {
  BulkConventionStatusBody,
  CreateConventionSkillBody,
  UpdateConventionBody,
} from './domain.js';
import { ConventionsService } from './service.js';

/**
 * M2 — conventions extractor.
 *   GET   /repos/:id/conventions              → candidates + last scan
 *   POST  /repos/:id/conventions/extract      → one model call over code-picked samples; grounded
 *   PATCH /repos/:id/conventions              → bulk status (e.g. Deselect all)
 *   PATCH /conventions/:id                    → edit rule / accept / reject
 *   GET   /repos/:id/conventions/skill-draft  → skill draft from the accepted ones
 *   POST  /repos/:id/conventions/skill        → save it (type convention, source extracted)
 */
export default async function conventionsRoutes(appBase: FastifyInstance) {
  const app = appBase.withTypeProvider<ZodTypeProvider>();
  const { container } = app;
  const skills = new SkillsService({
    skills: container.skillsRepo,
    countTokens: (text) => container.tokenizer.count(text),
  });
  const service = new ConventionsService({
    conventions: container.conventionsRepo,
    repos: container.reposRepo,
    samples: (repoId, n) => container.repoIntel.getConventionSamples(repoId, n),
    clone: container.cloneReader,
    settings: container.settingsRepo,
    llm: (id) => container.llm(id),
    skills: {
      create: (ws, input) => skills.create(ws, input),
      nameTaken: (ws, name) => container.skillsRepo.nameTaken(ws, name),
    },
  });

  app.get(
    '/repos/:id/conventions',
    { schema: { params: IdParams, response: { 200: ConventionsView } } },
    async (req) => {
      const { workspaceId } = await getContext(container, req);
      return service.list(workspaceId, req.params.id);
    },
  );

  app.post(
    '/repos/:id/conventions/extract',
    {
      schema: { params: IdParams, response: { 200: ConventionExtractResult } },
      // One billed model call per request.
      config: { rateLimit: { max: 5, timeWindow: '1 minute' } },
    },
    async (req) => {
      const { workspaceId } = await getContext(container, req);
      return service.extract(workspaceId, req.params.id);
    },
  );

  app.patch(
    '/repos/:id/conventions',
    { schema: { params: IdParams, body: BulkConventionStatusBody, response: { 200: ConventionsView } } },
    async (req) => {
      const { workspaceId } = await getContext(container, req);
      return service.setStatus(workspaceId, req.params.id, req.body.ids, req.body.status);
    },
  );

  app.patch(
    '/conventions/:id',
    { schema: { params: IdParams, body: UpdateConventionBody, response: { 200: ConventionCandidate } } },
    async (req) => {
      const { workspaceId } = await getContext(container, req);
      return service.update(workspaceId, req.params.id, req.body);
    },
  );

  app.get(
    '/repos/:id/conventions/skill-draft',
    { schema: { params: IdParams, response: { 200: ConventionSkillDraft } } },
    async (req) => {
      const { workspaceId } = await getContext(container, req);
      return service.skillDraft(workspaceId, req.params.id);
    },
  );

  app.post(
    '/repos/:id/conventions/skill',
    { schema: { params: IdParams, body: CreateConventionSkillBody, response: { 201: Skill } } },
    async (req, reply) => {
      const { workspaceId } = await getContext(container, req);
      const skill = await service.createSkill(workspaceId, req.params.id, req.body);
      reply.status(201);
      return skill;
    },
  );
}
