/**
 * PR Brief demo data: a stored brief for PR #482, so the Overview's PR Brief section, the Risk areas
 * list, the Review focus card and the "open in Files changed" links render without an LLM key
 * (the e2e lane may not call a model). Idempotent: `onConflictDoNothing` on `pr_id`, so a brief
 * the user regenerated is never overwritten.
 */
import { FEATURE_MODELS, PrBriefRecord } from '@devdigest/shared';
import type { Db } from './client.js';
import * as t from './schema.js';
import { PR_482_HEAD_SHA } from './seed-intent.js';

/** `src/config.ts` as seeded for #482 (see `CONFIG_PATCH` in seed.ts): additions are new lines 12-15. */
export const BRIEF_FOCUS_FILE = 'src/config.ts';
export const BRIEF_FOCUS_LINE = 14;
/** A caller of the limiter that the PR does not change: its risk ref must report "not in this PR's diff". */
export const BRIEF_CALLER_REF = 'src/api/billing.ts:30';

/** The seeded brief for PR #482 (built with the contract's own parser). */
export function seedBriefRecord(pr: { headSha: string }): PrBriefRecord {
  const feature = FEATURE_MODELS.find((m) => m.id === 'risk_brief');
  if (!feature) throw new Error("seed-brief: FEATURE_MODELS has no 'risk_brief' entry");
  return PrBriefRecord.parse({
    summary:
      'Adds a token-bucket rate limiter to the public API so unauthenticated clients cannot abuse it, and wires it into the webhook and user endpoints.',
    intent: {
      intent: 'Add rate limiting to the public API so unauthenticated clients cannot abuse it.',
      in_scope: ['Rate-limit middleware', 'Limits applied to /api/public/* routes', 'HTTP 429 responses with a Retry-After header'],
      out_of_scope: ['Authentication changes', 'New endpoints', 'Logging changes'],
    },
    blast: null,
    risks: {
      risks: [
        {
          kind: 'security',
          title: 'Rate-limit settings committed in config',
          explanation: 'The limiter reads its limits from src/config.ts, a file that already carries a hard-coded secret in this PR.',
          severity: 'high',
          file_refs: [`${BRIEF_FOCUS_FILE}:${BRIEF_FOCUS_LINE - 1}`],
        },
        {
          kind: 'compatibility',
          title: 'Existing callers now see HTTP 429',
          explanation: 'Clients that retry without backoff will start receiving 429 responses once the bucket is empty.',
          severity: 'medium',
          file_refs: ['src/middleware/ratelimit.ts:20', BRIEF_CALLER_REF],
        },
        {
          kind: 'performance',
          title: 'Per-request lookups in the users endpoint',
          explanation: 'The user list now runs the limiter for each request on top of its per-user queries.',
          severity: 'low',
          file_refs: ['src/api/users.ts'],
        },
      ],
    },
    review_focus: [
      { file: BRIEF_FOCUS_FILE, line: BRIEF_FOCUS_LINE, reason: 'The limit values every endpoint now depends on.' },
      { file: 'src/middleware/ratelimit.ts', line: 20, reason: 'Where a request is counted and rejected.' },
      { file: 'src/api/public/webhooks.ts', line: 10, reason: 'The first public route to use the limiter.' },
    ],
    head_sha: pr.headSha,
    generated_at: '2026-12-01T09:00:00.000Z',
    provider: feature.defaultProvider,
    model: feature.defaultModel,
    tokens_in: 1800,
    tokens_out: 420,
    cost_usd: 0.0008,
    inputs: [
      { input: 'title', status: 'used', tokens: 12 },
      { input: 'description', status: 'used', tokens: 25 },
      { input: 'intent', status: 'used', tokens: 60 },
      { input: 'blast_radius', status: 'missing', reason: 'no_data', tokens: 0 },
      { input: 'diff_stats', status: 'used', tokens: 90 },
    ],
    spec_paths: [],
    dropped: { risks: 0, risk_refs: 0, review_focus: 0 },
  });
}

export async function seedBriefDemo(db: Db, ctx: { pr482: { id: string } }): Promise<void> {
  const record = seedBriefRecord({ headSha: PR_482_HEAD_SHA });
  await db.insert(t.prBrief).values({ prId: ctx.pr482.id, json: record }).onConflictDoNothing();
}
