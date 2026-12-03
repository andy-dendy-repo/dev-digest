import { z } from 'zod';

/**
 * Domain schemas of the pulls module (Domain ring: zod only).
 *
 * `IdParams` in `_shared/schemas.ts` covers a single uuid `:id`; addressing a
 * PR the way a human does needs a repo uuid *and* a numeric segment, so the
 * schema lives here rather than in the shared contracts — nothing crosses the
 * API boundary, so neither `vendor/shared` copy has to change.
 */
/** `pull_requests.number` is int4; a larger value would reach Postgres as 22003. */
const MAX_INT4 = 2_147_483_647;

export const RepoPullParams = z.object({
  id: z.string().uuid(),
  number: z.coerce.number().int().positive().max(MAX_INT4),
});
export type RepoPullParams = z.infer<typeof RepoPullParams>;
