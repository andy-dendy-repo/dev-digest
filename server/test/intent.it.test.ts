import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { eq } from 'drizzle-orm';
import { PrIntentResponse } from '@devdigest/shared';
import { startPg, dockerAvailable, type PgFixture } from './helpers/pg.js';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/platform/config.js';
import { seed } from '../src/db/seed.js';
import { MockDocFetcher, MockEmbedder, MockGitClient, MockGitHubClient, MockLLMProvider } from '../src/adapters/mocks.js';
import * as t from '../src/db/schema.js';

/**
 * M3 Step 12 (IT) — `GET|POST /pulls/:id/intent` over real Postgres with the LLM mocked
 * (`overrides.llm` = MockLLMProvider with `structuredBySchema.IntentClassification`).
 * Spec §5, §8 contracts; plan Step 12. Needs Docker; skipped without it.
 *
 * Assumed wiring: `intent/routes.ts` registered in `modules/index.ts`; the service comes from
 * `container.intentService`; the classifier model is resolved with `resolveFeatureModel(…, 'review_intent')`
 * — the same mock is installed for `openrouter` AND `openai`, so the test holds whichever default is configured.
 */

const hasDocker = await dockerAvailable();
const d = hasDocker ? describe : describe.skip;

const config = () => loadConfig({ ...process.env, NODE_ENV: 'test' } as NodeJS.ProcessEnv);

const CLASSIFICATION = {
  intent: 'Add rate limiting to the public API.',
  in_scope: ['limiter middleware'],
  out_of_scope: ['auth changes'],
  sources_used: ['title', 'description', 'issue-1'],
  notes: null,
};

let seq = 0;
async function setupPr(db: PgFixture['handle']['db'], workspaceId: string) {
  const name = `intent-api-${seq++}`;
  const [repo] = await db
    .insert(t.repos)
    .values({ workspaceId, owner: 'acme', name, fullName: `acme/${name}` })
    .returning();
  const [pr] = await db
    .insert(t.pullRequests)
    .values({
      workspaceId,
      repoId: repo!.id,
      number: 700 + seq,
      title: 'Add rate limiting',
      author: 'marisa.koch',
      branch: 'feat/rl',
      base: 'main',
      headSha: 'a1b2c3d4',
      additions: 1,
      deletions: 0,
      filesCount: 1,
      status: 'needs_review',
      body: 'Adds rate limiting to the public API so one client cannot exhaust the pool. Closes #12.',
    })
    .returning();
  await db.insert(t.prFiles).values({
    prId: pr!.id,
    path: 'src/config.ts',
    additions: 1,
    deletions: 0,
    patch: '@@ -10,3 +10,4 @@\n   port: 3000,\n+  stripeKey: "sk_live_xxx",\n   redisUrl: x,',
  });
  return { repo: repo!, pr: pr! };
}

d('M3 intent API (Testcontainers pg)', () => {
  let pg: PgFixture;
  let workspaceId: string;

  beforeAll(async () => {
    pg = await startPg();
    await seed(pg.handle.db);
    const [ws] = await pg.handle.db.select().from(t.workspaces);
    workspaceId = ws!.id;
  });
  afterAll(async () => {
    await pg?.stop();
  });

  const llmCalls = (llm: MockLLMProvider) => llm.calls.filter((c) => c.method === 'completeStructured').length;

  async function makeApp(over: Partial<ReturnType<typeof config>> = {}) {
    const llm = new MockLLMProvider('openai', { structuredBySchema: { IntentClassification: CLASSIFICATION } });
    const app = await buildApp({
      config: { ...config(), ...over },
      db: pg.handle.db,
      overrides: {
        embedder: new MockEmbedder(),
        git: new MockGitClient(),
        github: new MockGitHubClient(),
        docFetcher: new MockDocFetcher(),
        llm: { openrouter: llm, openai: llm },
      },
    });
    return { app, llm };
  }

  async function pollUntilSettled(app: Awaited<ReturnType<typeof makeApp>>['app'], prId: string) {
    const deadline = Date.now() + 10_000;
    for (;;) {
      const res = await app.inject({ method: 'GET', url: `/pulls/${prId}/intent` });
      const body = res.json();
      if (body.status !== 'deriving' || Date.now() > deadline) return { res, body };
      await new Promise((r) => setTimeout(r, 25));
    }
  }

  it('GET: 200 deriving → polls to ready with the stored record; a second GET adds no LLM call', async () => {
    const { app, llm } = await makeApp();
    const { pr } = await setupPr(pg.handle.db, workspaceId);

    const first = await app.inject({ method: 'GET', url: `/pulls/${pr.id}/intent` });
    expect(first.statusCode).toBe(200);
    expect(PrIntentResponse.parse(first.json())).toMatchObject({ status: 'deriving', intent: null });

    const { res, body } = await pollUntilSettled(app, pr.id);
    expect(res.statusCode).toBe(200);
    const parsed = PrIntentResponse.parse(body);
    expect(parsed.status).toBe('ready');
    if (parsed.status !== 'ready') throw new Error('unreachable');
    expect(parsed.intent).toMatchObject({
      pr_id: pr.id,
      intent: CLASSIFICATION.intent,
      in_scope: CLASSIFICATION.in_scope,
      out_of_scope: CLASSIFICATION.out_of_scope,
      head_sha: 'a1b2c3d4',
      tokens_in: 100,
      tokens_out: 50,
    });
    expect(['high', 'medium', 'low']).toContain(parsed.intent.confidence);
    expect(parsed.intent.sources.length).toBeGreaterThan(0);
    expect(llmCalls(llm)).toBe(1);

    // persisted: one row per PR
    const rows = await pg.handle.db.select().from(t.prIntent).where(eq(t.prIntent.prId, pr.id));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ status: 'ready', headSha: 'a1b2c3d4' });

    // reload: the stored row is served, no further model call
    const again = await app.inject({ method: 'GET', url: `/pulls/${pr.id}/intent` });
    expect(PrIntentResponse.parse(again.json()).status).toBe('ready');
    expect(llmCalls(llm)).toBe(1);

    await app.close();
  });

  it('a moved head is served as stale (no automatic call); POST re-derives and the new row is ready', async () => {
    const { app, llm } = await makeApp();
    const { pr } = await setupPr(pg.handle.db, workspaceId);
    await app.inject({ method: 'GET', url: `/pulls/${pr.id}/intent` });
    await pollUntilSettled(app, pr.id);
    expect(llmCalls(llm)).toBe(1);

    await pg.handle.db.update(t.pullRequests).set({ headSha: 'ffff0000' }).where(eq(t.pullRequests.id, pr.id));
    const stale = PrIntentResponse.parse((await app.inject({ method: 'GET', url: `/pulls/${pr.id}/intent` })).json());
    expect(stale.status).toBe('stale');
    expect(stale.intent).toMatchObject({ head_sha: 'a1b2c3d4' });
    expect(llmCalls(llm)).toBe(1);

    const post = await app.inject({ method: 'POST', url: `/pulls/${pr.id}/intent` });
    expect(post.statusCode).toBe(202);
    expect(PrIntentResponse.parse(post.json())).toMatchObject({ status: 'deriving', intent: null });

    const { body } = await pollUntilSettled(app, pr.id);
    const fresh = PrIntentResponse.parse(body);
    expect(fresh.status).toBe('ready');
    expect(fresh.intent).toMatchObject({ head_sha: 'ffff0000' });
    expect(llmCalls(llm)).toBe(2);

    await app.close();
  });

  it('a classifier failure is a `failed` response with a reason code and a failed row, not a 5xx', async () => {
    const { app, llm } = await makeApp();
    llm.completeStructured = async () => {
      throw new Error('upstream 503 ' + 'q'.repeat(2000));
    };
    const { pr } = await setupPr(pg.handle.db, workspaceId);

    await app.inject({ method: 'GET', url: `/pulls/${pr.id}/intent` });
    const { res, body } = await pollUntilSettled(app, pr.id);
    expect(res.statusCode).toBe(200);
    const parsed = PrIntentResponse.parse(body);
    expect(parsed).toEqual({ status: 'failed', intent: null, reason: 'provider_error' });
    if (parsed.status !== 'failed') throw new Error('unreachable');
    expect(JSON.stringify(body)).not.toContain('qqqq'); // provider text never reaches the client

    const [row] = await pg.handle.db.select().from(t.prIntent).where(eq(t.prIntent.prId, pr.id));
    expect(row).toMatchObject({ status: 'failed', headSha: 'a1b2c3d4' });
    expect(row!.error).toBe(parsed.reason);

    await app.close();
  });

  it('a PR of another workspace is 404 for GET and POST, and nothing is derived', async () => {
    const { app, llm } = await makeApp();
    const [other] = await pg.handle.db.insert(t.workspaces).values({ name: 'other' }).returning();
    const { pr } = await setupPr(pg.handle.db, other!.id);

    const get = await app.inject({ method: 'GET', url: `/pulls/${pr.id}/intent` });
    expect(get.statusCode).toBe(404);
    const post = await app.inject({ method: 'POST', url: `/pulls/${pr.id}/intent` });
    expect(post.statusCode).toBe(404);
    expect(llmCalls(llm)).toBe(0);
    expect(await pg.handle.db.select().from(t.prIntent).where(eq(t.prIntent.prId, pr.id))).toHaveLength(0);

    await app.close();
  });

  it('POST is rate-limited: the 11th request within a minute is 429', async () => {
    // The global limiter (and so per-route limits) is off when NODE_ENV=test.
    const { app } = await makeApp({ nodeEnv: 'production', logLevel: 'silent' });
    const { pr } = await setupPr(pg.handle.db, workspaceId);

    const codes: number[] = [];
    for (let i = 0; i < 11; i++) {
      codes.push((await app.inject({ method: 'POST', url: `/pulls/${pr.id}/intent` })).statusCode);
    }
    expect(codes.slice(0, 10)).toEqual(Array(10).fill(202));
    expect(codes[10]).toBe(429);

    await app.close();
  });
});
