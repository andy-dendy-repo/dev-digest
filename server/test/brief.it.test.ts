import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { eq } from 'drizzle-orm';
import { PrBriefResponse } from '@devdigest/shared';
import { startPg, dockerAvailable, type PgFixture } from './helpers/pg.js';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/platform/config.js';
import { seed } from '../src/db/seed.js';
import { MockDocFetcher, MockEmbedder, MockGitClient, MockGitHubClient, MockLLMProvider } from '../src/adapters/mocks.js';
import { ConfigError } from '../src/platform/errors.js';
import * as t from '../src/db/schema.js';
import { GatedLLM, MARK, PATCH, structuredCalls } from './helpers/brief.js';

/**
 * SPEC-02 T7 [TDD] — `GET|POST /pulls/:id/brief` over real Postgres with the LLM mocked.
 * Plan: T7 + amendment 1 (rate limit joins) + amendment 6 (three patch markers). Needs Docker; skipped without it.
 *
 * Assumed wiring: `brief/routes.ts` registered in `modules/index.ts`; `container.briefStore` (BriefRepository);
 * BriefService built inside the routes plugin; the model is `resolveFeatureModel(…, 'risk_brief')` (openai default),
 * and the same mock is installed for every provider id so the test holds whichever default is configured.
 * Failure body: `{ error: { code: 'brief_generation_failed', message, details: { reason } } }`.
 */

const hasDocker = await dockerAvailable();
const d = hasDocker ? describe : describe.skip;

const config = () => loadConfig({ ...process.env, NODE_ENV: 'test' } as NodeJS.ProcessEnv);

const IT_ANSWER = {
  summary: `${MARK.answer} Adds rate limiting.`,
  risks: [
    {
      kind: 'security',
      title: 'Literal key in config',
      explanation: 'A live key is committed.',
      severity: 'high',
      file_refs: ['src/config.ts:12', 'src/not-in-pr.ts:3'],
    },
  ],
  review_focus: [{ file: './src/config.ts', line: 12, reason: 'Literal key' }],
};

const HEAD = 'a1b2c3d4';
let seq = 0;

d('SPEC-02 brief API (Testcontainers pg)', () => {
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

  async function setupPr(ownerWorkspaceId = workspaceId) {
    const name = `brief-api-${seq++}`;
    const [repo] = await pg.handle.db
      .insert(t.repos)
      .values({ workspaceId: ownerWorkspaceId, owner: 'acme', name, fullName: `acme/${name}` })
      .returning();
    const [pr] = await pg.handle.db
      .insert(t.pullRequests)
      .values({
        workspaceId: ownerWorkspaceId,
        repoId: repo!.id,
        number: 800 + seq,
        title: 'Add rate limiting',
        author: 'marisa.koch',
        branch: 'feat/rl',
        base: 'main',
        headSha: HEAD,
        additions: 1,
        deletions: 0,
        filesCount: 1,
        status: 'needs_review',
        body: 'Adds rate limiting to the public API.',
      })
      .returning();
    return { repo: repo!, pr: pr! };
  }

  /** GitHub mock whose PR detail carries the patch with the three markers (it is persisted as `pr_files`). */
  const github = () =>
    new MockGitHubClient({
      detail: {
        head_sha: HEAD,
        title: 'Add rate limiting',
        body: 'Adds rate limiting to the public API.',
        files: [{ path: 'src/config.ts', additions: 1, deletions: 0, patch: PATCH }],
        linked_issue: null,
      },
    });

  async function makeApp(opts: { llm?: MockLLMProvider; over?: Partial<ReturnType<typeof config>> } = {}) {
    const llm = opts.llm ?? new MockLLMProvider('openai', { structuredBySchema: { PrBriefAnswer: IT_ANSWER } });
    const app = await buildApp({
      config: { ...config(), ...opts.over },
      db: pg.handle.db,
      overrides: {
        embedder: new MockEmbedder(),
        git: new MockGitClient(),
        github: github(),
        docFetcher: new MockDocFetcher(),
        llm: { openrouter: llm, openai: llm, anthropic: llm },
      },
    });
    return { app, llm };
  }
  type App = Awaited<ReturnType<typeof makeApp>>['app'];

  const getBrief = (app: App, prId: string) => app.inject({ method: 'GET', url: `/pulls/${prId}/brief` });
  const postBrief = (app: App, prId: string) => app.inject({ method: 'POST', url: `/pulls/${prId}/brief` });
  const rowOf = async (prId: string) => (await pg.handle.db.select().from(t.prBrief).where(eq(t.prBrief.prId, prId)))[0];

  it('GET on a fresh PR → 200 none, no model call, no row', async () => {
    const { app, llm } = await makeApp();
    const { pr } = await setupPr();
    const res = await getBrief(app, pr.id);
    expect(res.statusCode).toBe(200);
    expect(PrBriefResponse.parse(res.json())).toEqual({ status: 'none', brief: null });
    expect(structuredCalls(llm)).toHaveLength(0);
    expect(await rowOf(pr.id)).toBeUndefined();
    await app.close();
  });

  it('POST → 200 ready with the validated record and a pr_brief row; GET after POST is ready with NO further model call', async () => {
    const { app, llm } = await makeApp();
    const { pr } = await setupPr();

    const post = await postBrief(app, pr.id);
    expect(post.statusCode).toBe(200);
    const body = post.json();
    const parsed = PrBriefResponse.parse(body);
    // the response serializer drops unknown keys: parsing must lose nothing
    expect(parsed).toEqual(body);
    expect(parsed.status).toBe('ready');
    expect(parsed.brief).toMatchObject({
      summary: IT_ANSWER.summary,
      head_sha: HEAD,
      tokens_in: 100,
      tokens_out: 50,
      cost_usd: 0.001,
    });
    // validated: the path outside the PR is gone, './' normalised
    expect(parsed.brief!.risks.risks[0]!.file_refs).toEqual(['src/config.ts:12']);
    expect(parsed.brief!.review_focus).toEqual([{ file: 'src/config.ts', line: 12, reason: 'Literal key' }]);
    expect(parsed.brief!.dropped).toMatchObject({ risk_refs: 1 });
    expect(structuredCalls(llm)).toHaveLength(1);

    const row = await rowOf(pr.id);
    expect(row).toBeDefined();
    expect(row!.json).toMatchObject({ summary: IT_ANSWER.summary, head_sha: HEAD });

    const get = await getBrief(app, pr.id);
    expect(get.statusCode).toBe(200);
    expect(PrBriefResponse.parse(get.json())).toEqual({ status: 'ready', brief: parsed.brief });
    expect(structuredCalls(llm)).toHaveLength(1); // AC-29 (server side)
    await app.close();
  });

  it('a moved head SHA is served as stale with the same content', async () => {
    const { app, llm } = await makeApp();
    const { pr } = await setupPr();
    const brief = PrBriefResponse.parse((await postBrief(app, pr.id)).json()).brief;

    await pg.handle.db.update(t.pullRequests).set({ headSha: 'ffff0000' }).where(eq(t.pullRequests.id, pr.id));
    const stale = PrBriefResponse.parse((await getBrief(app, pr.id)).json());
    expect(stale.status).toBe('stale');
    expect(stale.brief).toEqual(brief);
    expect(structuredCalls(llm)).toHaveLength(1);
    await app.close();
  });

  it('no hunk header, added or context line reaches any model message', async () => {
    const { app, llm } = await makeApp();
    const { pr } = await setupPr();
    expect((await postBrief(app, pr.id)).statusCode).toBe(200);

    const calls = structuredCalls(llm);
    expect(calls.length).toBeGreaterThan(0);
    const contents = calls.flatMap((c) => (c.req as { messages: { content: string }[] }).messages.map((m) => m.content));
    expect(contents.join('\n')).toContain('src/config.ts'); // the file list is sent
    for (const c of contents) {
      for (const forbidden of ['@@', MARK.hunkCtx, MARK.addedLine, MARK.contextLine]) expect(c, forbidden).not.toContain(forbidden);
    }
    // the markers really are in the stored pr_files (the test would be vacuous otherwise)
    const files = await pg.handle.db.select().from(t.prFiles).where(eq(t.prFiles.prId, pr.id));
    expect(files.some((f) => (f.patch ?? '').includes(MARK.addedLine))).toBe(true);
    await app.close();
  });

  it('a provider without a key → 409 with details.reason no_provider_key; the previous row is unchanged', async () => {
    const { app, llm } = await makeApp();
    const { pr } = await setupPr();
    expect((await postBrief(app, pr.id)).statusCode).toBe(200);
    const before = await rowOf(pr.id);

    llm.completeStructured = async () => {
      throw new ConfigError('OPENAI_API_KEY is not configured');
    };
    const res = await postBrief(app, pr.id);
    expect(res.statusCode).toBe(409);
    const err = res.json().error;
    expect(err.code).toBe('brief_generation_failed');
    expect(err.details).toEqual({ reason: 'no_provider_key' });
    expect(JSON.stringify(res.json())).not.toContain('OPENAI_API_KEY is not configured'); // reason code only
    expect(await rowOf(pr.id)).toEqual(before);
    await app.close();
  });

  it('two parallel POSTs make ONE model call and both return 200 with equal bodies', async () => {
    const llm = new GatedLLM('openai', { structuredBySchema: { PrBriefAnswer: IT_ANSWER } });
    const { app } = await makeApp({ llm });
    const { pr } = await setupPr();

    const first = postBrief(app, pr.id);
    await expectStarted(llm);
    const second = postBrief(app, pr.id);
    await settleRequests();
    // GET during the generation reports it
    expect(PrBriefResponse.parse((await getBrief(app, pr.id)).json())).toEqual({ status: 'generating', brief: null });
    llm.release();

    const [a, b] = await Promise.all([first, second]);
    expect([a.statusCode, b.statusCode]).toEqual([200, 200]);
    expect(a.json()).toEqual(b.json());
    expect(llm.started).toBe(1);
    expect(structuredCalls(llm)).toHaveLength(1);
    await app.close();
  });

  it('rate limit: 12 concurrent POSTs on one PR during a generation all join → 200, equal bodies, 1 LLM call', async () => {
    const llm = new GatedLLM('openai', { structuredBySchema: { PrBriefAnswer: IT_ANSWER } });
    const { app } = await makeApp({ llm, over: { nodeEnv: 'production', logLevel: 'silent' } });
    const { pr } = await setupPr();

    const first = postBrief(app, pr.id);
    await expectStarted(llm);
    const joiners = Array.from({ length: 11 }, () => postBrief(app, pr.id));
    await settleRequests();
    llm.release();

    const all = await Promise.all([first, ...joiners]);
    expect(all.map((r) => r.statusCode)).toEqual(Array(12).fill(200));
    const bodies = all.map((r) => JSON.stringify(r.json()));
    expect(new Set(bodies).size).toBe(1);
    expect(llm.started).toBe(1);
    await app.close();
  });

  it('rate limit: 11th sequential new generation → 429', async () => {
    const { app } = await makeApp({ over: { nodeEnv: 'production', logLevel: 'silent' } });
    const { pr } = await setupPr();
    const codes: number[] = [];
    for (let i = 0; i < 11; i++) codes.push((await postBrief(app, pr.id)).statusCode);
    expect(codes.slice(0, 10)).toEqual(Array(10).fill(200));
    expect(codes[10]).toBe(429);
    await app.close();
  });

  it('a PR of another workspace is 404 on GET and POST, with 0 model calls and no row', async () => {
    const { app, llm } = await makeApp();
    const [other] = await pg.handle.db.insert(t.workspaces).values({ name: 'other-brief' }).returning();
    const { pr } = await setupPr(other!.id);
    // control: the route exists and answers for a PR of the active workspace (a missing route is also a 404)
    const own = await setupPr();
    expect((await getBrief(app, own.pr.id)).statusCode).toBe(200);
    expect(structuredCalls(llm)).toHaveLength(0);
    expect((await getBrief(app, pr.id)).statusCode).toBe(404);
    expect((await postBrief(app, pr.id)).statusCode).toBe(404);
    expect(structuredCalls(llm)).toHaveLength(0);
    expect(await rowOf(pr.id)).toBeUndefined();
    await app.close();
  });

  it('a malformed id is 422 on both routes', async () => {
    const { app, llm } = await makeApp();
    expect((await getBrief(app, 'not-a-uuid')).statusCode).toBe(422);
    expect((await postBrief(app, 'not-a-uuid')).statusCode).toBe(422);
    expect(structuredCalls(llm)).toHaveLength(0);
    await app.close();
  });

  it('deleting the PR deletes its brief (AC-56)', async () => {
    const { app } = await makeApp();
    const { pr } = await setupPr();
    await postBrief(app, pr.id);
    expect(await rowOf(pr.id)).toBeDefined();
    await pg.handle.db.delete(t.pullRequests).where(eq(t.pullRequests.id, pr.id));
    expect(await rowOf(pr.id)).toBeUndefined();
    await app.close();
  });

  it('survives a restart: a new app on the same database serves the stored brief with no model call', async () => {
    const first = await makeApp();
    const { pr } = await setupPr();
    const brief = PrBriefResponse.parse((await postBrief(first.app, pr.id)).json()).brief;
    await first.app.close();

    const second = await makeApp();
    const res = PrBriefResponse.parse((await getBrief(second.app, pr.id)).json());
    expect(res).toEqual({ status: 'ready', brief });
    expect(structuredCalls(second.llm)).toHaveLength(0);
    await second.app.close();
  });
});

/** Waits until the gated model has been entered (the generation is registered as in flight). */
async function expectStarted(llm: GatedLLM) {
  const deadline = Date.now() + 5000;
  while (llm.started === 0 && Date.now() < deadline) await new Promise((r) => setTimeout(r, 10));
  expect(llm.started).toBe(1);
}

/** Lets the other in-flight requests reach the server before the gate opens. */
const settleRequests = () => new Promise((r) => setTimeout(r, 100));
