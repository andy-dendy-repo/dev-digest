/**
 * M3 demo data: PR #483 (spec-linked, one out-of-scope CRITICAL finding) and ready
 * `pr_intent` rows for #482 and #483, so the intent card, "Missing context" and the
 * "Outside PR scope" badge render without an LLM key. Idempotent: the PR is created
 * once; intents use `onConflictDoNothing` on `pr_id`.
 */
import { and, eq } from 'drizzle-orm';
import { FEATURE_MODELS, type Provider } from '@devdigest/shared';
import type { Db } from './client.js';
import * as t from './schema.js';

export const PR_482_HEAD_SHA = 'a1b2c3d4e5f6';
export const PR_483_HEAD_SHA = 'b7c8d9e0f1a2';

const SPEC_PATH = 'specs/rate-limit-overrides.md';
const NOTION_URL = 'https://acme.notion.site/Rate-limit-overrides-0f3a9c';

const PR_483_BODY = [
  'Lets support set a per-tenant rate-limit override instead of one global limit.',
  '',
  `Design: [${SPEC_PATH}](${SPEC_PATH})`,
  `Rollout notes (internal): ${NOTION_URL}`,
].join('\n');

const OVERRIDES_PATCH = [
  '@@ -0,0 +1,18 @@',
  '+import { getTenantOverride } from "../config/tenants.js";',
  '+',
  '+export function limitFor(tenantId: string, fallback: number): number {',
  '+  const override = getTenantOverride(tenantId);',
  '+  return override?.requestsPerMinute ?? fallback;',
  '+}',
].join('\n');

const SESSION_PATCH = [
  '@@ -22,7 +22,7 @@ export function setSessionCookie(res: Response, token: string) {',
  '   res.cookie("sid", token, {',
  '     httpOnly: true,',
  '-    secure: true,',
  '+    secure: false,',
  '     sameSite: "lax",',
  '   });',
  ' }',
].join('\n');

/** The `review_intent` registry default: what the service would use (and record) with no workspace override. */
export function intentModel(): { provider: Provider; model: string } {
  const f = FEATURE_MODELS.find((m) => m.id === 'review_intent');
  if (!f) throw new Error("seed-intent: FEATURE_MODELS has no 'review_intent' entry");
  return { provider: f.defaultProvider, model: f.defaultModel };
}

export async function seedIntentDemo(
  db: Db,
  ctx: { workspaceId: string; repoId: string; pr482: { id: string } },
): Promise<void> {
  const { workspaceId, repoId } = ctx;
  const { provider, model } = intentModel();

  // ---- PR #483 (per-tenant overrides) ----
  // One transaction: a partial failure must not leave #483 half-seeded behind the `!existing` guard.
  const pr483 = await db.transaction(async (tx) => {
    const [existing] = await tx
      .select()
      .from(t.pullRequests)
      .where(and(eq(t.pullRequests.repoId, repoId), eq(t.pullRequests.number, 483)));
    if (existing) return existing;

    const [pr] = await tx
      .insert(t.pullRequests)
      .values({
        workspaceId,
        repoId,
        number: 483,
        title: 'Add per-tenant rate-limit overrides',
        author: 'jonas.weber',
        branch: 'feat/tenant-rate-limits',
        base: 'main',
        headSha: PR_483_HEAD_SHA,
        additions: 22,
        deletions: 1,
        filesCount: 2,
        status: 'needs_review',
        body: PR_483_BODY,
      })
      .returning();
    if (!pr) throw new Error('seed-intent: PR #483 insert returned no row');

    await tx.insert(t.prFiles).values([
      { prId: pr.id, path: 'src/middleware/tenant-limits.ts', additions: 18, deletions: 0, patch: OVERRIDES_PATCH },
      { prId: pr.id, path: 'src/auth/session.ts', additions: 4, deletions: 1, patch: SESSION_PATCH },
    ]);

    await tx.insert(t.prCommits).values({
      prId: pr.id,
      sha: PR_483_HEAD_SHA,
      message: 'Add per-tenant rate-limit overrides',
      author: 'jonas.weber',
    });

    const [review] = await tx
      .insert(t.reviews)
      .values({
        workspaceId,
        prId: pr.id,
        kind: 'review',
        verdict: 'request_changes',
        summary:
          'The override lookup matches the spec, but the PR also weakens the session cookie, which is outside its stated scope.',
        score: 48,
        model: 'seed',
      })
      .returning();
    if (!review) throw new Error('seed-intent: review insert returned no row');

    await tx.insert(t.findings).values({
      reviewId: review.id,
      file: 'src/auth/session.ts',
      startLine: 25,
      endLine: 25,
      severity: 'CRITICAL',
      category: 'security',
      title: 'Session cookie no longer marked Secure',
      rationale: 'Line 25 sets `secure: false`, so the session id can be sent over plain HTTP.',
      suggestion: 'Revert the change; this PR is about rate limits and should not touch session handling.',
      confidence: 0.94,
      scope: 'out',
    });
    return pr;
  });

  // ---- ready intents (never overwrite a derived or re-derived row) ----
  await db
    .insert(t.prIntent)
    .values([
      {
        prId: ctx.pr482.id,
        intent: 'Add rate limiting to the public API so unauthenticated clients cannot abuse it.',
        inScope: [
          'Rate-limit middleware',
          'Limits applied to /api/public/* routes',
          'HTTP 429 responses with a Retry-After header',
        ],
        outOfScope: ['Authentication changes', 'New endpoints', 'Logging changes'],
        // No sources read and a ~88-char body: codeConfidence() gives 'medium'.
        confidence: 'medium',
        // The body links nothing, so the resolver stores no issue/doc sources.
        sources: [],
        missingContext: [],
        notes: null,
        headSha: PR_482_HEAD_SHA,
        provider,
        model,
        tokensIn: 640,
        tokensOut: 120,
        costUsd: 0.0002,
        status: 'ready',
      },
      {
        prId: pr483.id,
        intent: 'Let support configure a per-tenant rate-limit override that replaces the global limit.',
        inScope: [
          'Per-tenant override lookup in the rate-limit middleware',
          'Fallback to the global limit when no override exists',
        ],
        outOfScope: ['Authentication and session handling', 'A UI for managing overrides', 'Changes to the global limit'],
        confidence: 'high',
        sources: [
          { id: 'doc-1', kind: 'repo_doc', ref: SPEC_PATH, status: 'used', chars: 2310 },
          {
            id: 'doc-2',
            kind: 'web_doc',
            ref: NOTION_URL,
            status: 'unavailable',
            chars: 0,
            reason: 'requires auth',
          },
        ],
        missingContext: [{ ref: NOTION_URL, reason: 'requires auth' }],
        notes: 'The rollout notes page needs a login, so rollout details were not considered.',
        headSha: PR_483_HEAD_SHA,
        provider,
        model,
        tokensIn: 1480,
        tokensOut: 180,
        costUsd: 0.0004,
        status: 'ready',
      },
    ])
    .onConflictDoNothing();
}
