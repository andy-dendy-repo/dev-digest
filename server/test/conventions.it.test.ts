import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { startPg, dockerAvailable, type PgFixture } from './helpers/pg.js';
import { buildTestApp as buildApp } from './helpers/app.js';
import { loadConfig } from '../src/platform/config.js';
import { seed } from '../src/db/seed.js';
import * as t from '../src/db/schema.js';
import { MockCloneReader, MockGitClient, MockGitHubClient, MockLLMProvider } from '../src/adapters/mocks.js';
import { SkillsRepository } from '../src/modules/skills/repository.js';
import type { RepoIntel } from '../src/modules/repo-intel/types.js';

const hasDocker = await dockerAvailable();
const d = hasDocker ? describe : describe.skip;

const USERS = [
  'export async function getUser(id: string) {',
  '  const user = await db.users.find(id);',
  '  const posts = await db.posts.findMany({ userId: id });',
  '  return { user, posts };',
  '}',
].join('\n');
const REDIS = "import { Redis } from 'ioredis';\nexport const redis = new Redis(config.redisUrl);\n";

/** What the (mock) model answers: two grounded candidates and three that are not. */
const EXTRACTION = {
  conventions: [
    {
      rule: 'Always use async/await instead of .then() chains',
      evidence_path: 'src/api/users.ts',
      evidence_snippet: 'const user = await db.users.find(id);\nconst posts = await db.posts.findMany({ userId: id });',
      confidence: 0.91,
    },
    {
      rule: 'Redis access goes through the src/lib/redis.ts singleton',
      evidence_path: 'src/lib/redis.ts',
      evidence_snippet: 'export const redis = new Redis(config.redisUrl);',
      confidence: 0.85,
    },
    { rule: 'Ghost file', evidence_path: 'src/ghost.ts', evidence_snippet: 'export const ghost = 1;', confidence: 0.8 },
    { rule: 'Invented code', evidence_path: 'src/api/users.ts', evidence_snippet: 'users.find(id).then(cb);', confidence: 0.7 },
    { rule: 'Not sampled', evidence_path: 'src/other.ts', evidence_snippet: 'export const other = true;', confidence: 0.6 },
  ],
};

/**
 * M2 conventions extractor over real Postgres with the LLM mocked: one model
 * call per run, grounding in code, review state, re-scan without duplicates,
 * and the accepted ones → a `convention` / `extracted` skill linked to an agent.
 */
d('conventions API', () => {
  let pg: PgFixture;
  let workspaceId: string;
  let repoId: string;

  beforeAll(async () => {
    pg = await startPg();
    await seed(pg.handle.db);
    const [ws] = await pg.handle.db.select().from(t.workspaces).limit(1);
    workspaceId = ws!.id;
    const [repo] = await pg.handle.db
      .insert(t.repos)
      .values({ workspaceId, owner: 'acme', name: 'conv-api', fullName: 'acme/conv-api', clonePath: '/clones/acme/conv-api' })
      .returning();
    repoId = repo!.id;
  });
  afterAll(async () => {
    await pg?.stop();
  });

  function makeApp(llm: MockLLMProvider) {
    const config = loadConfig({ ...process.env, NODE_ENV: 'test' } as NodeJS.ProcessEnv);
    const repoIntel = {
      getConventionSamples: async () => ['src/api/users.ts', 'src/lib/redis.ts', 'src/unreadable.ts'],
    } as unknown as RepoIntel;
    return buildApp({
      config,
      db: pg.handle.db,
      overrides: {
        git: new MockGitClient(),
        github: new MockGitHubClient(),
        tokenizer: { count: (s) => s.length },
        llm: { openai: llm },
        repoIntel,
        cloneReader: new MockCloneReader({
          'tsconfig.json': '{ "compilerOptions": { "strict": true } }',
          'src/api/users.ts': USERS,
          'src/lib/redis.ts': REDIS,
          'src/other.ts': 'export const other = true;',
        }),
      },
    });
  }
  const goodLlm = () => new MockLLMProvider('openai', { structuredBySchema: { ConventionExtraction: EXTRACTION } });

  it('seeds the demo repo with three conventions once (re-seed keeps decisions)', async () => {
    const [demo] = await pg.handle.db.select().from(t.repos).where(eq(t.repos.fullName, 'acme/payments-api'));
    const rows = () => pg.handle.db.select().from(t.conventions).where(eq(t.conventions.repoId, demo!.id));
    expect((await rows()).map((r) => r.status).sort()).toEqual(['accepted', 'pending', 'pending']);
    await seed(pg.handle.db);
    expect(await rows()).toHaveLength(3);
  });

  it('shows an empty list before the first run', async () => {
    const app = await makeApp(goodLlm());
    const res = await app.inject({ method: 'GET', url: `/repos/${repoId}/conventions` });
    expect(res.json()).toEqual({ candidates: [], last_scan_at: null });
    await app.close();
  });

  it('extracts with ONE model call, drops ungrounded candidates in code, then reviews, re-scans and builds a skill', async () => {
    const llm = goodLlm();
    const app = await makeApp(llm);

    // --- extract
    const run = await app.inject({ method: 'POST', url: `/repos/${repoId}/conventions/extract` });
    expect(run.statusCode).toBe(200);
    const result = run.json();
    expect(llm.calls.filter((c) => c.method === 'completeStructured')).toHaveLength(1);
    expect(result.sampled_files).toBe(3); // tsconfig + 2 readable samples
    expect(result.dropped).toBe(3);
    expect(result.candidates.map((c: { rule: string }) => c.rule)).toEqual([
      'Always use async/await instead of .then() chains',
      'Redis access goes through the src/lib/redis.ts singleton',
    ]);
    const [asyncRule, redisRule] = result.candidates;
    expect(asyncRule).toMatchObject({
      status: 'pending',
      accepted: false,
      evidence_path: 'src/api/users.ts',
      evidence_start_line: 2,
      evidence_end_line: 3,
      confidence: 0.91,
    });
    expect(asyncRule.evidence_snippet).toBe(
      'const user = await db.users.find(id);\nconst posts = await db.posts.findMany({ userId: id });',
    );

    // --- review: accept + edit one, reject the other
    const accepted = await app.inject({
      method: 'PATCH',
      url: `/conventions/${asyncRule.id}`,
      payload: { status: 'accepted', rule: 'Use async/await, never .then() chains' },
    });
    expect(accepted.json()).toMatchObject({ status: 'accepted', accepted: true, rule: 'Use async/await, never .then() chains' });
    expect(
      (await app.inject({ method: 'PATCH', url: `/conventions/${redisRule.id}`, payload: { status: 'rejected' } })).json(),
    ).toMatchObject({ status: 'rejected', accepted: false });
    expect((await app.inject({ method: 'PATCH', url: `/conventions/${asyncRule.id}`, payload: {} })).statusCode).toBe(422);

    // --- re-scan: decided rows are kept and not duplicated (the edited one is matched by its evidence)
    const rescan = await app.inject({ method: 'POST', url: `/repos/${repoId}/conventions/extract` });
    const rules = rescan.json().candidates.map((c: { rule: string; status: string }) => `${c.status}:${c.rule}`);
    expect(rules).toContain('accepted:Use async/await, never .then() chains');
    expect(rules).toContain('rejected:Redis access goes through the src/lib/redis.ts singleton');
    expect(rules.filter((r: string) => r.includes('Redis access'))).toHaveLength(1);
    expect(rules).toHaveLength(2);
    expect(llm.calls.filter((c) => c.method === 'completeStructured')).toHaveLength(2);

    // --- draft: accepted only
    const draft = (await app.inject({ method: 'GET', url: `/repos/${repoId}/conventions/skill-draft` })).json();
    expect(draft).toMatchObject({ name: 'conv-api-conventions', type: 'convention', convention_ids: [asyncRule.id] });
    expect(draft.body).toContain('Use async/await, never .then() chains');
    expect(draft.body).toContain('Detected in `src/api/users.ts:2-3`');
    expect(draft.body).not.toContain('Redis');

    // --- a rejected id cannot go into the skill
    const bad = await app.inject({
      method: 'POST',
      url: `/repos/${repoId}/conventions/skill`,
      payload: { ...draft, enabled: true, convention_ids: [redisRule.id] },
    });
    expect(bad.statusCode).toBe(422);

    // --- save (edited) → convention / extracted with evidence files
    const created = await app.inject({
      method: 'POST',
      url: `/repos/${repoId}/conventions/skill`,
      payload: { name: draft.name, description: draft.description, body: `${draft.body}\n\nEdited.`, enabled: true, convention_ids: draft.convention_ids },
    });
    expect(created.statusCode).toBe(201);
    const skill = created.json();
    expect(skill).toMatchObject({
      name: 'conv-api-conventions',
      type: 'convention',
      source: 'extracted',
      enabled: true,
      evidence_files: ['src/api/users.ts'],
    });
    expect(skill.body).toMatch(/Edited\.$/);
    // the next draft gets a free name
    expect((await app.inject({ method: 'GET', url: `/repos/${repoId}/conventions/skill-draft` })).json().name).toBe(
      'conv-api-conventions-2',
    );

    // --- link to an agent: it takes part in that agent's runs
    const [agent] = await pg.handle.db
      .select()
      .from(t.agents)
      .where(and(eq(t.agents.workspaceId, workspaceId), eq(t.agents.name, 'General Reviewer')));
    const link = await app.inject({
      method: 'PUT',
      url: `/agents/${agent!.id}/skills`,
      payload: { skills: [{ skill_id: skill.id, enabled: true }] },
    });
    expect(link.statusCode).toBe(200);
    const effective = await new SkillsRepository(pg.handle.db).effectiveForAgent(agent!.id);
    expect(effective.map((s) => s.name)).toEqual(['conv-api-conventions']);

    // --- deselect all → nothing accepted → no draft
    const bulk = await app.inject({
      method: 'PATCH',
      url: `/repos/${repoId}/conventions`,
      payload: { ids: [asyncRule.id], status: 'pending' },
    });
    expect(bulk.json().candidates.every((c: { accepted: boolean }) => !c.accepted)).toBe(true);
    expect((await app.inject({ method: 'GET', url: `/repos/${repoId}/conventions/skill-draft` })).statusCode).toBe(422);
    await app.close();
  });

  it('reports a failed model call as a readable 502 and stores nothing new', async () => {
    const broken = new MockLLMProvider('openai', { structuredBySchema: { ConventionExtraction: { nope: true } } });
    const app = await makeApp(broken);
    const before = (await app.inject({ method: 'GET', url: `/repos/${repoId}/conventions` })).json().candidates.length;
    const res = await app.inject({ method: 'POST', url: `/repos/${repoId}/conventions/extract` });
    expect(res.statusCode).toBe(502);
    expect(res.json().error.message).toMatch(/^The openai model \(.+\) call failed: /);
    expect((await app.inject({ method: 'GET', url: `/repos/${repoId}/conventions` })).json().candidates).toHaveLength(before);
    await app.close();
  });

  it('refuses a repo that is not cloned (409) and an unknown repo (404)', async () => {
    const [uncloned] = await pg.handle.db
      .insert(t.repos)
      .values({ workspaceId, owner: 'acme', name: 'fresh', fullName: 'acme/fresh' })
      .returning();
    const app = await makeApp(goodLlm());
    expect((await app.inject({ method: 'POST', url: `/repos/${uncloned!.id}/conventions/extract` })).statusCode).toBe(409);
    const unknown = '00000000-0000-4000-8000-000000000000';
    expect((await app.inject({ method: 'GET', url: `/repos/${unknown}/conventions` })).statusCode).toBe(404);
    expect(
      (await app.inject({ method: 'PATCH', url: `/conventions/${unknown}`, payload: { status: 'accepted' } })).statusCode,
    ).toBe(404);
    await app.close();
  });
});
