import { z } from 'zod';

/**
 * Conventions domain. The API request shapes live in the shared contracts (the
 * client builds the same bodies) and are re-exported here; the model's output
 * schema is local — only this module talks to the model.
 */
export {
  UpdateConventionRequest as UpdateConventionBody,
  BulkConventionStatusRequest as BulkConventionStatusBody,
  CreateConventionSkillRequest as CreateConventionSkillBody,
} from '@devdigest/shared';
export type { UpdateConventionRequest as UpdateConventionInput } from '@devdigest/shared';

/**
 * What the model returns for one extraction run (`schemaName:
 * 'ConventionExtraction'`). Deliberately loose — no length or range limits, so
 * the provider's strict JSON-schema mode accepts it; the grounding step clamps,
 * trims and drops in code.
 */
export const ConventionExtraction = z.object({
  conventions: z.array(
    z.object({
      rule: z.string(),
      evidence_path: z.string(),
      evidence_snippet: z.string(),
      confidence: z.number(),
    }),
  ),
});
export type ConventionExtraction = z.infer<typeof ConventionExtraction>;
export type RawConvention = ConventionExtraction['conventions'][number];

/** Parsed body of POST /repos/:id/conventions/skill (defaults applied). */
export interface CreateConventionSkillInput {
  name: string;
  description: string;
  type: 'rubric' | 'convention' | 'security' | 'custom';
  body: string;
  enabled: boolean;
  convention_ids: string[];
}
