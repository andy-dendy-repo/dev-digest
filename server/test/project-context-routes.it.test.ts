import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { GitHubClient } from '@devdigest/shared';
import { startPg, dockerAvailable, type PgFixture } from './helpers/pg.js';
import { buildTestApp as buildApp } from './helpers/app.js';
import { loadConfig } from '../src/platform/config.js';
import { seed } from '../src/db/seed.js';
import * as t from '../src/db/schema.js';
import { MockContextFiles, MockGitClient } from '../src/adapters/mocks.js';

const hasDocker = await dockerAvailable();
const d = hasDocker ? describe : describe.skip;

const forbiddenGitHub = (hits: string[]): GitHubClient =>
  new Proxy({} as GitHubClient, {
    get: (_t, prop) =>
      prop === 'then'
        ? undefined
        : () => {
            hits.push(String(prop));
            throw new Error(`project context reached GitHub: ${String(prop)}`);
          },
  });

/** SPEC-01 T6: the six Project Context routes over real Postgres, files mocked. */
d('project-context routes', () => {
  let pg: PgFixture;
  let repoId: string;
  let foreignRepoId: string;
  let foreignAgentId: string;
  let foreignSkillId: string;
  const ghHits: string[] = [];
  const files = new MockContextFiles({
    'specs/s.md': '# Spec\nbody',
    'docs/a.md': 'aaa',
    'src/readme.md': 'not a document',
  });

  beforeAll(async () => {
    pg = await startPg();
    await seed(pg.handle.db);
    const [ws] = await pg.handle.db.select().from(t.workspaces).limit(1);
    const [repo] = await pg.handle.db
      .insert(t.repos)
      .values({ workspaceId: ws!.id, owner: 'acme', name: 'ctx', fullName: 'acme/ctx', clonePath: '/clones/acme/ctx' })
      .returning();
    repoId = repo!.id;
    const [fws] = await pg.handle.db.insert(t.workspaces).values({ name: 'Foreign ctx' }).returning();
    const [frepo] = await pg.handle.db
      .insert(t.repos)
      .values({ workspaceId: fws!.id, owner: 'o', name: 'f', fullName: 'o/f', clonePath: '/clones/o/f' })
      .returning();
    foreignRepoId = frepo!.id;
    const [fagent] = await pg.handle.db
      .insert(t.agents)
      .values({ workspaceId: fws!.id, name: 'Foreign', provider: 'openai', model: 'm', systemPrompt: 'p' })
      .returning();
    foreignAgentId = fagent!.id;
    const [fskill] = await pg.handle.db
      .insert(t.skills)
      .values({ workspaceId: fws!.id, name: 'foreign-skill', description: 'd', type: 'rubric', source: 'manual', body: 'b' })
      .returning();
    foreignSkillId = fskill!.id;
  });
  afterAll(async () => {
    await pg?.stop();
  });

  function makeApp() {
    const config = loadConfig({ ...process.env, NODE_ENV: 'test' } as NodeJS.ProcessEnv);
    return buildApp({
      config,
      db: pg.handle.db,
      overrides: {
        git: new MockGitClient(),
        github: forbiddenGitHub(ghHits),
        contextFiles: files,
        tokenizer: { count: (s) => s.length },
      },
    });
  }

  async function makeAgent(app: Awaited<ReturnType<typeof makeApp>>, name: string) {
    const res = await app.inject({
      method: 'POST',
      url: '/agents',
      payload: { name, provider: 'openai', model: 'gpt-4o-mini', system_prompt: 'p' },
    });
    return res.json() as { id: string; version: number };
  }

  it('GET listing 200 sorted with tokens, and zero GitHub calls (AC-13)', async () => {
    const app = await makeApp();
    const res = await app.inject({ method: 'GET', url: `/repos/${repoId}/context` });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.documents.map((x: { path: string; type: string; tokens: number }) => [x.path, x.type, x.tokens])).toEqual([
      ['specs/s.md', 'specs', 11],
      ['docs/a.md', 'docs', 3],
    ]);
    expect(body).toMatchObject({ cloning: false, files_total: 2, tokens_total: 14, truncated: false });
    expect(ghHits).toEqual([]);
    await app.close();
  });

  it('document 200 for a listed path, 404 for a gone file and for a path outside the roots (AC-18)', async () => {
    const app = await makeApp();
    const ok = await app.inject({ method: 'GET', url: `/repos/${repoId}/context/document?path=docs/a.md` });
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toMatchObject({ path: 'docs/a.md', type: 'docs', content: 'aaa', used_by_agents: 0 });
    const gone = await app.inject({ method: 'GET', url: `/repos/${repoId}/context/document?path=docs/gone.md` });
    expect(gone.statusCode).toBe(404);
    const outside = await app.inject({ method: 'GET', url: `/repos/${repoId}/context/document?path=src/readme.md` });
    expect(outside.statusCode).toBe(404);
    await app.close();
  });

  it('PUT agent paths 200, GET returns the order, agent version unchanged; skill likewise', async () => {
    const app = await makeApp();
    const agent = await makeAgent(app, 'ctx-route-agent');
    const put = await app.inject({
      method: 'PUT',
      url: `/agents/${agent.id}/context`,
      payload: { paths: ['specs/s.md', 'docs/a.md'] },
    });
    expect(put.statusCode).toBe(200);
    expect(put.json()).toEqual({ paths: ['specs/s.md', 'docs/a.md'] });
    const got = await app.inject({ method: 'GET', url: `/agents/${agent.id}/context` });
    expect(got.json()).toEqual({ paths: ['specs/s.md', 'docs/a.md'] });
    const after = (await app.inject({ method: 'GET', url: `/agents/${agent.id}` })).json();
    expect(after.version).toBe(agent.version);

    const skill = (
      await app.inject({
        method: 'POST',
        url: '/skills',
        payload: { name: 'ctx-route-skill', description: 'd', type: 'rubric', body: 'b' },
      })
    ).json();
    const sput = await app.inject({ method: 'PUT', url: `/skills/${skill.id}/context`, payload: { paths: ['docs/a.md'] } });
    expect(sput.statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url: `/skills/${skill.id}/context` })).json()).toEqual({ paths: ['docs/a.md'] });
    expect((await app.inject({ method: 'GET', url: `/skills/${skill.id}` })).json().version).toBe(skill.version);
    await app.close();
  });

  it('PUT with an extra key or a bad path is 422 and the previous paths are kept (AC-37)', async () => {
    const app = await makeApp();
    const agent = await makeAgent(app, 'ctx-route-agent-422');
    await app.inject({ method: 'PUT', url: `/agents/${agent.id}/context`, payload: { paths: ['docs/a.md'] } });
    const extra = await app.inject({
      method: 'PUT',
      url: `/agents/${agent.id}/context`,
      payload: { paths: ['specs/s.md'], version: 9 },
    });
    expect(extra.statusCode).toBe(422);
    const bad = await app.inject({
      method: 'PUT',
      url: `/agents/${agent.id}/context`,
      payload: { paths: ['specs/s.md', 'docs/../x.md'] },
    });
    expect(bad.statusCode).toBe(422);
    expect(JSON.stringify(bad.json())).toContain('docs/../x.md');
    const dup = await app.inject({
      method: 'PUT',
      url: `/agents/${agent.id}/context`,
      payload: { paths: ['docs/a.md', 'docs/a.md'] },
    });
    expect(dup.statusCode).toBe(422);
    expect((await app.inject({ method: 'GET', url: `/agents/${agent.id}/context` })).json()).toEqual({ paths: ['docs/a.md'] });
    await app.close();
  });

  it('a foreign repo, agent or skill is 404', async () => {
    const app = await makeApp();
    expect((await app.inject({ method: 'GET', url: `/repos/${foreignRepoId}/context` })).statusCode).toBe(404);
    expect(
      (await app.inject({ method: 'GET', url: `/repos/${foreignRepoId}/context/document?path=docs/a.md` })).statusCode,
    ).toBe(404);
    expect((await app.inject({ method: 'GET', url: `/agents/${foreignAgentId}/context` })).statusCode).toBe(404);
    expect(
      (await app.inject({ method: 'PUT', url: `/agents/${foreignAgentId}/context`, payload: { paths: ['docs/a.md'] } })).statusCode,
    ).toBe(404);
    expect((await app.inject({ method: 'GET', url: `/skills/${foreignSkillId}/context` })).statusCode).toBe(404);
    expect(
      (await app.inject({ method: 'PUT', url: `/skills/${foreignSkillId}/context`, payload: { paths: ['docs/a.md'] } })).statusCode,
    ).toBe(404);
    await app.close();
  });

  it('a malformed uuid is 422', async () => {
    const app = await makeApp();
    for (const url of ['/repos/nope/context', '/agents/nope/context', '/skills/nope/context']) {
      expect((await app.inject({ method: 'GET', url })).statusCode, url).toBe(422);
    }
    expect((await app.inject({ method: 'GET', url: `/repos/${repoId}/context/document` })).statusCode).toBe(422);
    await app.close();
  });
});
