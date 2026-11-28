/**
 * Skills domain: the request shapes of the Skills API live in the shared
 * contracts (the client builds the same bodies); re-exported here so the route
 * and the service share one definition.
 */
export {
  CreateSkillRequest as CreateSkillBody,
  UpdateSkillRequest as UpdateSkillBody,
  SkillImportRequest as SkillImportBody,
} from '@devdigest/shared';
import type { CreateSkillRequest } from '@devdigest/shared';

/** A create from code, not the API: may also record the files the skill was grounded in. */
export type CreateSkillWithEvidence = CreateSkillRequest & { evidenceFiles?: string[] };

export type {
  CreateSkillRequest as CreateSkillInput,
  UpdateSkillRequest as UpdateSkillInput,
  SkillImportRequest as SkillImportInput,
} from '@devdigest/shared';
