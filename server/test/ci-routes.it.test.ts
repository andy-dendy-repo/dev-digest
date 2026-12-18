import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { startPg, dockerAvailable, type PgFixture } from './helpers/pg.js';
import { buildTestApp as buildApp } from './helpers/app.js';
import { loadConfig } from '../src/platform/config.js';
import { eq } from 'drizzle-orm';
import { seed } from '../src/db/seed.js';
import { agentRuns, ciInstallations, pullRequests, repos, workspaces } from '../src/db/schema.js';
import { MockGitClient, MockGitHubClient, MockRunnerBundleSource } from '../src/adapters/mocks.js';
import type { MockGitHubOptions } from '../src/adapters/mocks.js';
import { writeZip } from '../src/modules/ci/zip.js';
import { RESULT_ARTIFACT_NAME, RESULT_FILE } from '../src/modules/ci/domain.js';

const hasDocker = await dockerAvailable();
const d = hasDocker ? describe : describe.skip;

if (!hasDocker) {
  // eslint-disable-next-line no-console
  console.warn('[ci-routes] Docker not available — skipping integration tests.');
}

const RUNNER_BODY = 'console.log("SECRET-RUNNER-BODY-0xC0FFEE");\n';
const SHA = 'b'.repeat(40);

/** T11 (specs/export-to-ci.plan.md) — the 7 CI routes over a real Postgres. */
d('Export-to-CI routes', () => {
  let pg: PgFixture;
  let counter = 5000;

  beforeAll(async () => {
    pg = await startPg();
    await seed(pg.handle.db);
  });
  afterAll(async () => {
    await pg?.stop();
  });

  /**
   * Every call gets its own GitHub repo id so installations of different tests never
   * collide. `opts` may depend on that id (artifact identity).
   */
  async function makeApp(
    opts: MockGitHubOptions | ((repoId: number) => MockGitHubOptions) = {},
    bundle: string | null = RUNNER_BODY,
  ) {
    const repoId = counter++;
    const o = typeof opts === 'function' ? opts(repoId) : opts;
    const github = new MockGitHubClient({ ...o, repository: { id: repoId, defaultBranch: 'trunk', ...o.repository } });
    const config = loadConfig({ ...process.env, NODE_ENV: 'test' } as NodeJS.ProcessEnv);
    const app = await buildApp({
      config,
      db: pg.handle.db,
      overrides: { git: new MockGitClient(), github, runnerBundle: new MockRunnerBundleSource(bundle) },
    });
    return { app, github, repoId };
  }
  type App = Awaited<ReturnType<typeof makeApp>>['app'];

  let agentSeq = 0;
  async function createAgent(app: App, over: Record<string, unknown> = {}) {
    const res = await app.inject({
      method: 'POST',
      url: '/agents',
      payload: {
        name: `CI Route Agent ${++agentSeq}`,
        provider: 'openrouter',
        model: 'deepseek/deepseek-v4-flash',
        system_prompt: 'Review the diff.',
        ...over,
      },
    });
    expect(res.statusCode).toBe(201);
    return res.json() as { id: string; name: string };
  }

  const body = (over: Record<string, unknown> = {}) => ({
    repo: 'acme/widgets',
    post_as: 'github_review',
    triggers: ['opened', 'synchronize'],
    ...over,
  });

  it('GET /agents/:id/ci → 200 with an empty overview for a fresh agent', async () => {
    const { app } = await makeApp();
    const agent = await createAgent(app);
    const res = await app.inject({ method: 'GET', url: `/agents/${agent.id}/ci` });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ installations: [], runs: [], active_repos: 0 });
    await app.close();
  });

  it('preview → 200 with the generated files, secret status and no runner contents', async () => {
    const { app, github } = await makeApp({ secretStatus: { OPENROUTER_API_KEY: 'set' } });
    const agent = await createAgent(app);

    const res = await app.inject({ method: 'POST', url: `/agents/${agent.id}/ci/preview`, payload: body() });

    expect(res.statusCode).toBe(200);
    const json = res.json();
    expect(json.secrets).toEqual([
      { name: 'OPENROUTER_API_KEY', status: 'set' },
      { name: 'GITHUB_TOKEN', status: 'auto' },
    ]);
    expect(json.files.map((f: { path: string }) => f.path)).toEqual(
      expect.arrayContaining(['.github/workflows/devdigest-review.yml', '.devdigest/runner/index.js']),
    );
    expect(res.body).not.toContain('SECRET-RUNNER-BODY');
    expect(github.committed).toHaveLength(0);
    await app.close();
  });

  it('export-ci → 200 with the PR url, then the overview lists the installation', async () => {
    const { app, github, repoId } = await makeApp();
    const agent = await createAgent(app);

    const res = await app.inject({ method: 'POST', url: `/agents/${agent.id}/export-ci`, payload: body() });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({
      pr_url: 'https://github.com/mock/mock/pull/1',
      installation: { agent_id: agent.id, repo: 'acme/widgets', repo_github_id: repoId, post_as: 'github_review' },
    });
    expect(res.body).not.toContain('SECRET-RUNNER-BODY');
    expect(github.committed[0]).toMatchObject({ branch: 'devdigest/ci', base: 'trunk' });

    const overview = await app.inject({ method: 'GET', url: `/agents/${agent.id}/ci` });
    expect(overview.json()).toMatchObject({ active_repos: 1, installations: [{ repo: 'acme/widgets' }] });
    await app.close();
  });

  it('ci/zip → application/zip attachment named after the repo, holding the runner, and records an install', async () => {
    const { app } = await makeApp();
    const agent = await createAgent(app);

    const res = await app.inject({ method: 'POST', url: `/agents/${agent.id}/ci/zip`, payload: body() });

    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toContain('application/zip');
    expect(res.headers['content-disposition']).toBe('attachment; filename="devdigest-ci-widgets.zip"');
    expect(res.rawPayload.subarray(0, 2).toString()).toBe('PK');
    expect(res.rawPayload.includes(Buffer.from('SECRET-RUNNER-BODY-0xC0FFEE'))).toBe(true);
    const overview = await app.inject({ method: 'GET', url: `/agents/${agent.id}/ci` });
    expect(overview.json().installations).toHaveLength(1);
    expect(overview.json().installations[0].pr_url).toBeNull();
    await app.close();
  });

  it('ci/update → 200 with one result per installation', async () => {
    const { app } = await makeApp();
    const agent = await createAgent(app);
    await app.inject({ method: 'POST', url: `/agents/${agent.id}/export-ci`, payload: body() });

    const res = await app.inject({ method: 'POST', url: `/agents/${agent.id}/ci/update` });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual([
      { repo: 'acme/widgets', pr_url: 'https://github.com/mock/mock/pull/1', error: null },
    ]);
    await app.close();
  });

  it('GET /ci/runs → 200 array; POST /ci/runs/refresh without a body → 200', async () => {
    const { app } = await makeApp();

    const runs = await app.inject({ method: 'GET', url: '/ci/runs' });
    expect(runs.statusCode).toBe(200);
    expect(Array.isArray(runs.json())).toBe(true);

    const refresh = await app.inject({ method: 'POST', url: '/ci/runs/refresh' });
    expect(refresh.statusCode).toBe(200);
    expect(refresh.json()).toEqual({ ingested: 0, known: 0, rejected: [], failed: [] });
    await app.close();
  });

  it('refresh ingests a verified run once, and CI Runs lists it (AC-79, 87)', async () => {
    const runId = 880_001;
    const { app } = await makeApp((repoId) => ({
      workflowRuns: [
        {
          id: runId,
          headSha: SHA,
          conclusion: 'success',
          htmlUrl: `https://github.com/acme/widgets/actions/runs/${runId}`,
          prNumbers: [3],
          repositoryFullName: 'acme/widgets',
          startedAt: '2026-12-18T10:00:00Z',
        },
      ],
      artifacts: { [runId]: [{ id: 55, name: RESULT_ARTIFACT_NAME, sizeInBytes: 200, expired: false }] },
      // the agent is created right after, so it gets the next sequence number
      artifactZips: {
        55: writeZip([
          {
            path: RESULT_FILE,
            contents: JSON.stringify({
              findings_count: 2, critical: 0, warning: 2, suggestion: 0, cost_usd: 0.01, duration_ms: 2000,
              agent: `CI Route Agent ${agentSeq + 1}`, version: '1', pr_number: 3, repository: 'acme/widgets',
              repository_id: repoId, run_id: runId, head_sha: SHA,
            }),
          },
        ]),
      },
    }));
    const agent = await createAgent(app);
    await app.inject({ method: 'POST', url: `/agents/${agent.id}/export-ci`, payload: body() });

    const first = await app.inject({ method: 'POST', url: '/ci/runs/refresh', payload: { agent_id: agent.id } });
    expect(first.json()).toEqual({ ingested: 1, known: 0, rejected: [], failed: [] });
    const second = await app.inject({ method: 'POST', url: '/ci/runs/refresh', payload: { agent_id: agent.id } });
    expect(second.json()).toEqual({ ingested: 0, known: 1, rejected: [], failed: [] });

    const runs = (await app.inject({ method: 'GET', url: '/ci/runs' })).json();
    expect(runs.find((r: { github_run_id: number }) => r.github_run_id === runId)).toMatchObject({
      agent: agent.name,
      verdict: 'passed',
      findings_count: 2,
      source: 'ci',
      pr_number: 3,
    });
    await app.close();
  });

  it('an API key sent in the body never reaches the response, the stored row or the committed files (AC-35)', async () => {
    const KEY = 'sk-or-v1-fake-AC35';
    const { app, github } = await makeApp();
    const agent = await createAgent(app);
    const payload = body({ openrouter_api_key: KEY });

    const preview = await app.inject({ method: 'POST', url: `/agents/${agent.id}/ci/preview`, payload });
    const exported = await app.inject({ method: 'POST', url: `/agents/${agent.id}/export-ci`, payload });

    expect([200, 422]).toContain(preview.statusCode);
    expect([200, 422]).toContain(exported.statusCode);
    expect(preview.body).not.toContain(KEY);
    expect(exported.body).not.toContain(KEY);
    expect(JSON.stringify(github.committed)).not.toContain(KEY);
    expect(JSON.stringify(github.openedPrs)).not.toContain(KEY);
    const rows = await pg.handle.db.select().from(ciInstallations);
    expect(JSON.stringify(rows)).not.toContain(KEY);
    const overview = await app.inject({ method: 'GET', url: `/agents/${agent.id}/ci` });
    expect(overview.body).not.toContain(KEY);
    await app.close();
  });

  it('export with an unknown / non-editable file path → 422 naming the path (AC-59)', async () => {
    const { app, github } = await makeApp();
    const agent = await createAgent(app);

    const res = await app.inject({
      method: 'POST',
      url: `/agents/${agent.id}/export-ci`,
      payload: body({ files: [{ path: '.github/workflows/other.yml', contents: 'x' }] }),
    });

    expect(res.statusCode).toBe(422);
    expect(res.body).toContain('.github/workflows/other.yml');
    expect(github.committed).toHaveLength(0);
    await app.close();
  });

  it('GET /pulls/:id/runs still returns 200 once a CI run is linked to the imported PR (Q5)', async () => {
    const runId = 880_002;
    const [w] = await pg.handle.db.select().from(workspaces);
    const [r] = await pg.handle.db
      .insert(repos)
      .values({ workspaceId: w!.id, owner: 'acme', name: 'widgets', fullName: 'acme/widgets' })
      .returning();
    const [pr] = await pg.handle.db
      .insert(pullRequests)
      .values({ workspaceId: w!.id, repoId: r!.id, number: 4, title: 't', author: 'a', branch: 'b', base: 'main', headSha: SHA })
      .returning();
    const { app } = await makeApp((repoId) => ({
      workflowRuns: [
        {
          id: runId,
          headSha: SHA,
          conclusion: 'success',
          htmlUrl: `https://github.com/acme/widgets/actions/runs/${runId}`,
          prNumbers: [4],
          repositoryFullName: 'acme/widgets',
          startedAt: '2026-12-18T10:00:00Z',
        },
      ],
      artifacts: { [runId]: [{ id: 56, name: RESULT_ARTIFACT_NAME, sizeInBytes: 200, expired: false }] },
      artifactZips: {
        56: writeZip([
          {
            path: RESULT_FILE,
            contents: JSON.stringify({
              findings_count: 1, critical: 0, warning: 1, suggestion: 0, cost_usd: 0.01, duration_ms: 2000,
              agent: `CI Route Agent ${agentSeq + 1}`, version: '1', pr_number: 4, repository: 'acme/widgets',
              repository_id: repoId, run_id: runId, head_sha: SHA,
            }),
          },
        ]),
      },
    }));
    const agent = await createAgent(app);
    await app.inject({ method: 'POST', url: `/agents/${agent.id}/export-ci`, payload: body() });
    const refresh = await app.inject({ method: 'POST', url: '/ci/runs/refresh', payload: { agent_id: agent.id } });
    expect(refresh.json()).toMatchObject({ ingested: 1 });
    const linked = await pg.handle.db.select().from(agentRuns).where(eq(agentRuns.prId, pr!.id));
    expect(linked).toHaveLength(1);

    const res = await app.inject({ method: 'GET', url: `/pulls/${pr!.id}/runs` });

    expect(res.statusCode).toBe(200);
    expect(Array.isArray(res.json())).toBe(true);
    await app.close();
  });

  it('malformed :id → 422 on every agent route; unknown agent → 404', async () => {
    const { app } = await makeApp();
    const bad = 'not-a-uuid';
    const calls = [
      { method: 'GET', url: `/agents/${bad}/ci` },
      { method: 'POST', url: `/agents/${bad}/ci/preview`, payload: body() },
      { method: 'POST', url: `/agents/${bad}/export-ci`, payload: body() },
      { method: 'POST', url: `/agents/${bad}/ci/update` },
      { method: 'POST', url: `/agents/${bad}/ci/zip`, payload: body() },
    ] as const;
    for (const c of calls) {
      const res = await app.inject(c);
      expect(res.statusCode, `${c.method} ${c.url}`).toBe(422);
    }
    const unknown = await app.inject({ method: 'GET', url: '/agents/00000000-0000-4000-8000-000000000000/ci' });
    expect(unknown.statusCode).toBe(404);
    await app.close();
  });

  it('invalid body → 422; malformed refresh agent_id → 422', async () => {
    const { app } = await makeApp();
    const agent = await createAgent(app);
    const res = await app.inject({
      method: 'POST',
      url: `/agents/${agent.id}/export-ci`,
      payload: body({ repo: 'no-slash' }),
    });
    expect(res.statusCode).toBe(422);
    const refresh = await app.inject({ method: 'POST', url: '/ci/runs/refresh', payload: { agent_id: 'x' } });
    expect(refresh.statusCode).toBe(422);
    await app.close();
  });

  it('refusals map to HTTP errors: other agent installed → 409, non-OpenRouter → 422, no bundle → 500 with the hint', async () => {
    const { app } = await makeApp();
    const first = await createAgent(app);
    const second = await createAgent(app);
    const exported = await app.inject({ method: 'POST', url: `/agents/${first.id}/export-ci`, payload: body() });
    expect(exported.statusCode).toBe(200);

    const conflict = await app.inject({ method: 'POST', url: `/agents/${second.id}/ci/preview`, payload: body() });
    expect(conflict.statusCode).toBe(409);
    expect(conflict.body).toContain(first.name);

    const openai = await createAgent(app, { provider: 'openai', model: 'gpt-4o-mini' });
    const wrong = await app.inject({
      method: 'POST',
      url: `/agents/${openai.id}/ci/preview`,
      payload: body({ repo: 'acme/other' }),
    });
    expect(wrong.statusCode).toBe(422);
    await app.close();

    const nobundle = await makeApp({}, null);
    const agent = await createAgent(nobundle.app);
    const res = await nobundle.app.inject({
      method: 'POST',
      url: `/agents/${agent.id}/ci/preview`,
      payload: body(),
    });
    expect(res.statusCode).toBe(500);
    expect(res.body).toContain('pnpm build');
    await nobundle.app.close();
  });
});
