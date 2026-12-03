/**
 * M3 Smart Diff demo data: PR #484 ("Retry failed webhook deliveries with backoff") with one
 * patched file per role, one review with three findings and a ready `pr_intent` row, so the
 * grouped Files changed tab, the `● 2` counter, inline finding cards and the "outside the patch"
 * block render without an LLM key. Idempotent: the PR is created once (transaction + `!existing`
 * guard); the intent uses `onConflictDoNothing` on `pr_id`.
 */
import { and, eq } from 'drizzle-orm';
import type { Db } from './client.js';
import * as t from './schema.js';
import { intentModel } from './seed-intent.js';

export const PR_484_HEAD_SHA = 'c3d4e5f6a7b8';
export const PR_484_TITLE = 'Retry failed webhook deliveries with backoff';

/** Finding titles the client and the e2e flow assert on. */
export const PR_484_FINDING_TITLES = {
  critical: 'Retry loop never gives up',
  warning: 'Backoff has no jitter',
  suggestion: 'Cache the subscriber lookup per event type',
} as const;

const PR_484_BODY = [
  'Failed webhook deliveries are now retried with exponential backoff instead of being dropped.',
  '',
  '- new `deliverWithRetry` helper',
  '- `dispatch` uses it for every subscriber',
  '- docs and a lockfile bump for `p-retry`',
].join('\n');

/** Unified-diff hunk with counts computed from its lines (` ` context, `-` removed, `+` added). */
function hunk(oldStart: number, newStart: number, lines: string[], section = ''): string {
  const count = (c: string) => lines.filter((l) => l.startsWith(c)).length;
  const oldCount = count(' ') + count('-');
  const newCount = count(' ') + count('+');
  const header = `@@ -${oldStart},${oldCount} +${newStart},${newCount} @@${section ? ` ${section}` : ''}`;
  return [header, ...lines].join('\n');
}

const added = (lines: string[]): string[] => lines.map((l) => `+${l}`);

const RETRY_SOURCE = [
  'import { sleep } from "../util/sleep.js";',
  'import type { Delivery } from "./types.js";',
  '',
  'const BASE_DELAY_MS = 500;',
  '',
  'export async function deliverWithRetry(',
  '  send: (d: Delivery) => Promise<Response>,',
  '  delivery: Delivery,',
  '): Promise<Response> {',
  '  let attempt = 0;',
  '  for (;;) {',
  '    const res = await send(delivery);',
  '    if (res.ok) return res;',
  '    attempt += 1;',
  '    await sleep(BASE_DELAY_MS * 2 ** attempt);',
  '  }',
  '}',
];

/** 1-based new-side line of the first source line starting with `prefix`. */
function lineOf(source: string[], prefix: string): number {
  const i = source.findIndex((l) => l.trimStart().startsWith(prefix));
  if (i < 0) throw new Error(`seed-smart-diff: no line starting with "${prefix}"`);
  return i + 1;
}

const RETRY_LOOP_LINE = lineOf(RETRY_SOURCE, 'for (;;)');
const RETRY_SLEEP_LINE = lineOf(RETRY_SOURCE, 'await sleep(');
/** A line of dispatch.ts that sits above its only hunk (which starts at line 40). */
const DISPATCH_LOOKUP_LINE = 18;

const FILES: { path: string; patch: string; additions: number; deletions: number }[] = [
  {
    path: 'pnpm-lock.yaml',
    patch: hunk(2410, 2410, [
      '   /ms@2.1.3:',
      '     resolution: {integrity: sha512-6FlzubTLZG3J2a/NVCAleEhjzq5oxgHyaCU9yYXvcLsvoVaHJq/s5xXI6/XXP6tz7R9xAOtHnSO/tXtF3WRTlA==}',
      '+',
      '+  /p-retry@6.2.0:',
      '+    resolution: {integrity: sha512-JA6nkq6hKyWLLasXQXUrO4z8BUZGUt/LjlJxx8Gb2+2ntodU/SS63YZ8b0LUTbQ8ZB9iwOfhEPhg4ykKnn2KsA==}',
      "+    engines: {node: '>=16.17'}",
      '+    dependencies:',
      "+      '@types/retry': 0.12.2",
      '+      is-network-error: 1.0.1',
      '+      retry: 0.13.1',
      ' ',
      '   /nanoid@3.3.7:',
    ], 'packages:'),
    additions: 8,
    deletions: 0,
  },
  {
    path: 'docs/webhooks.md',
    patch: hunk(0, 1, added([
      '# Webhook delivery',
      '',
      'A failed delivery is retried with exponential backoff (500 ms, 1 s, 2 s, ...).',
      'A delivery succeeds on the first 2xx response.',
    ])),
    additions: 4,
    deletions: 0,
  },
  {
    path: 'src/webhooks/retry.test.ts',
    patch: hunk(0, 1, added([
      'import { describe, it, expect, vi } from "vitest";',
      'import { deliverWithRetry } from "./retry.js";',
      '',
      'describe("deliverWithRetry", () => {',
      '  it("returns the first successful response", async () => {',
      '    const send = vi.fn().mockResolvedValue({ ok: true });',
      '    const res = await deliverWithRetry(send, { target: "t", event: "e" } as never);',
      '    expect(res.ok).toBe(true);',
      '    expect(send).toHaveBeenCalledTimes(1);',
      '  });',
      '});',
    ])),
    additions: 11,
    deletions: 0,
  },
  {
    path: 'src/webhooks/index.ts',
    patch: hunk(1, 1, [
      ' export { dispatch } from "./dispatch.js";',
      '+export { deliverWithRetry } from "./retry.js";',
      ' export type { WebhookEvent } from "./types.js";',
    ]),
    additions: 1,
    deletions: 0,
  },
  {
    path: 'src/webhooks/retry.ts',
    patch: hunk(0, 1, added(RETRY_SOURCE)),
    additions: RETRY_SOURCE.length,
    deletions: 0,
  },
  {
    path: 'src/webhooks/dispatch.ts',
    patch: hunk(
      40,
      40,
      [
        ' export async function dispatch(event: WebhookEvent): Promise<void> {',
        '   const targets = await subscribers(event.type);',
        '   for (const target of targets) {',
        '-    await send(target, event);',
        '+    await deliverWithRetry(',
        '+      (d) => send(d.target, d.event),',
        '+      { target, event },',
        '+    );',
        '   }',
        ' }',
      ],
      'export async function dispatch(event: WebhookEvent): Promise<void> {',
    ),
    additions: 4,
    deletions: 1,
  },
];

export async function seedSmartDiffDemo(db: Db, ctx: { workspaceId: string; repoId: string }): Promise<void> {
  const { workspaceId, repoId } = ctx;
  const { provider, model } = intentModel();

  // One transaction: a partial failure must not leave #484 half-seeded behind the `!existing` guard.
  const pr484 = await db.transaction(async (tx) => {
    const [existing] = await tx
      .select()
      .from(t.pullRequests)
      .where(and(eq(t.pullRequests.repoId, repoId), eq(t.pullRequests.number, 484)));
    if (existing) return existing;

    const [pr] = await tx
      .insert(t.pullRequests)
      .values({
        workspaceId,
        repoId,
        number: 484,
        title: PR_484_TITLE,
        author: 'priya.nair',
        branch: 'feat/webhook-retry',
        base: 'main',
        headSha: PR_484_HEAD_SHA,
        additions: FILES.reduce((n, f) => n + f.additions, 0),
        deletions: FILES.reduce((n, f) => n + f.deletions, 0),
        filesCount: FILES.length,
        status: 'needs_review',
        body: PR_484_BODY,
      })
      .returning();
    if (!pr) throw new Error('seed-smart-diff: PR #484 insert returned no row');

    await tx.insert(t.prFiles).values(FILES.map((f) => ({ prId: pr.id, ...f })));

    await tx.insert(t.prCommits).values({
      prId: pr.id,
      sha: PR_484_HEAD_SHA,
      message: PR_484_TITLE,
      author: 'priya.nair',
    });

    const [review] = await tx
      .insert(t.reviews)
      .values({
        workspaceId,
        prId: pr.id,
        agentId: null,
        kind: 'review',
        verdict: 'request_changes',
        summary:
          'The retry helper never stops retrying and backs off without jitter; dispatch also looks the subscribers up on every event.',
        score: 55,
        model: 'seed',
      })
      .returning();
    if (!review) throw new Error('seed-smart-diff: review insert returned no row');

    await tx.insert(t.findings).values([
      {
        reviewId: review.id,
        file: 'src/webhooks/retry.ts',
        startLine: RETRY_LOOP_LINE,
        endLine: RETRY_LOOP_LINE,
        severity: 'CRITICAL',
        category: 'bug',
        title: PR_484_FINDING_TITLES.critical,
        rationale:
          'Nothing bounds `attempt`, so a permanently failing endpoint is retried forever and the delay grows without limit.',
        suggestion: 'Stop after a fixed number of attempts and return the last response.',
        confidence: 0.93,
      },
      {
        reviewId: review.id,
        file: 'src/webhooks/retry.ts',
        startLine: RETRY_SLEEP_LINE,
        endLine: RETRY_SLEEP_LINE,
        severity: 'WARNING',
        category: 'perf',
        title: PR_484_FINDING_TITLES.warning,
        rationale: 'Every failed delivery waits exactly the same time, so retries from many events hit the endpoint together.',
        suggestion: 'Add random jitter to the delay.',
        confidence: 0.81,
      },
      {
        reviewId: review.id,
        file: 'src/webhooks/dispatch.ts',
        startLine: DISPATCH_LOOKUP_LINE,
        endLine: DISPATCH_LOOKUP_LINE,
        severity: 'SUGGESTION',
        category: 'perf',
        title: PR_484_FINDING_TITLES.suggestion,
        rationale: '`subscribers()` queries the database on every event, although subscriptions rarely change.',
        suggestion: 'Cache the lookup per event type for a few seconds.',
        confidence: 0.7,
      },
    ]);
    return pr;
  });

  // ready intent, so opening #484 never starts a derivation (never overwrite a derived row)
  await db
    .insert(t.prIntent)
    .values({
      prId: pr484.id,
      intent: 'Retry failed webhook deliveries with exponential backoff instead of dropping them.',
      inScope: ['A retry helper with exponential backoff', 'Dispatch uses the helper for every subscriber'],
      outOfScope: ['Changing the webhook payload', 'A dead-letter queue'],
      confidence: 'medium',
      sources: [],
      missingContext: [],
      notes: null,
      headSha: PR_484_HEAD_SHA,
      provider,
      model,
      tokensIn: 720,
      tokensOut: 130,
      costUsd: 0.0002,
      status: 'ready',
    })
    .onConflictDoNothing();
}
