import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { eq } from 'drizzle-orm';
import { startPg, dockerAvailable, type PgFixture } from './helpers/pg.js';
import { seed } from '../src/db/seed.js';
import * as t from '../src/db/schema.js';
import { CiRepository } from '../src/modules/ci/repository.js';
import type {
  CiAgentRunInsert,
  CiRunInsert,
  UpsertInstallationInput,
} from '../src/modules/ci/ports.js';

const hasDocker = await dockerAvailable();
const d = hasDocker ? describe : describe.skip;

if (!hasDocker) {
  // eslint-disable-next-line no-console
  console.warn('[ci-repository] Docker not available — skipping integration tests.');
}

/** T2 / T8 (specs/export-to-ci.plan.md) — AC-46, 49, 55, 87, 88 over real Postgres. */
d('CiRepository (real Postgres)', () => {
  let pg: PgFixture;
  let repo: CiRepository;
  let ws: string;
  let agentA: string;
  let agentB: string;
  let nextRunId = 1000;

  beforeAll(async () => {
    pg = await startPg();
    await seed(pg.handle.db);
    repo = new CiRepository(pg.handle.db);
    const [w] = await pg.handle.db.select().from(t.workspaces);
    ws = w!.id;
    agentA = await makeAgent(ws, 'Agent A');
    agentB = await makeAgent(ws, 'Agent B');
  });
  afterAll(async () => {
    await pg?.stop();
  });

  async function makeAgent(workspaceId: string, name: string): Promise<string> {
    const [a] = await pg.handle.db
      .insert(t.agents)
      .values({ workspaceId, name, provider: 'openrouter', model: 'm', systemPrompt: 'p' })
      .returning({ id: t.agents.id });
    return a!.id;
  }

  const upsertInput = (over: Partial<UpsertInstallationInput> = {}): UpsertInstallationInput => ({
    agentId: agentA,
    repo: 'acme/widgets',
    repoGithubId: 111,
    targetType: 'gha',
    agentSlug: 'agent-a',
    postAs: 'github_review',
    triggers: ['opened', 'synchronize'],
    workflowVersion: 1,
    prUrl: null,
    ...over,
  });

  async function install(over: Partial<UpsertInstallationInput> = {}) {
    return repo.upsertInstallation(upsertInput(over));
  }

  const runInsert = (installationId: string, over: Partial<CiRunInsert> = {}): CiRunInsert => ({
    repo: 'acme/widgets',
    pr_number: 7,
    head_sha: 'a'.repeat(40),
    github_run_id: nextRunId++,
    github_url: 'https://github.com/acme/widgets/actions/runs/1',
    verdict: 'passed',
    findings_count: 2,
    critical: 0,
    warning: 1,
    suggestion: 1,
    cost_usd: 0.02,
    duration_ms: 3000,
    ran_at: '2026-12-18T10:00:00.000Z',
    workspaceId: ws,
    ciInstallationId: installationId,
    agentId: agentA,
    prUrl: 'https://github.com/acme/widgets/pull/7',
    ...over,
  });

  const agentRunInsert = (over: Partial<CiAgentRunInsert> = {}): CiAgentRunInsert => ({
    workspaceId: ws,
    agentId: agentA,
    prId: null,
    status: 'done',
    ranAt: '2026-12-18T10:00:00.000Z',
    durationMs: 3000,
    costUsd: 0.02,
    findingsCount: 2,
    error: null,
    ...over,
  });

  const ciRunsOf = (githubRunId: number) =>
    pg.handle.db.select().from(t.ciRuns).where(eq(t.ciRuns.githubRunId, githubRunId));

  it('upsert keeps the first agent_slug and updates the other fields (AC-46, AC-55)', async () => {
    const first = await install({ repoGithubId: 201, agentSlug: 'first-slug', postAs: 'github_review', prUrl: null });
    const second = await install({
      repoGithubId: 201,
      agentSlug: 'renamed-slug',
      postAs: 'pr_comment',
      triggers: ['reopened'],
      prUrl: 'https://github.com/acme/widgets/pull/1',
      workflowVersion: 2,
    });

    expect(second.id).toBe(first.id);
    expect(second.agent_slug).toBe('first-slug');
    expect(second).toMatchObject({
      post_as: 'pr_comment',
      triggers: ['reopened'],
      pr_url: 'https://github.com/acme/widgets/pull/1',
      workflow_version: 2,
      repo_github_id: 201,
    });
    expect(await repo.findInstallation(agentA, 201)).toMatchObject({ id: first.id, agent_slug: 'first-slug' });
    expect(await repo.findInstallation(agentA, 999_999)).toBeNull();
  });

  it('installationOfOtherAgent names a different agent only, scoped to the workspace (AC-49)', async () => {
    await install({ repoGithubId: 202 });

    expect(await repo.installationOfOtherAgent(ws, 202, agentA)).toBeNull();
    expect(await repo.installationOfOtherAgent(ws, 202, agentB)).toEqual({ agentName: 'Agent A' });

    const [foreign] = await pg.handle.db.insert(t.workspaces).values({ name: 'Foreign ci' }).returning();
    expect(await repo.installationOfOtherAgent(foreign!.id, 202, agentB)).toBeNull();
  });

  it('listInstallations is scoped by workspace and optionally by agent', async () => {
    await install({ repoGithubId: 203, repo: 'acme/list-a' });
    const [foreign] = await pg.handle.db.insert(t.workspaces).values({ name: 'Foreign list' }).returning();
    const foreignAgent = await makeAgent(foreign!.id, 'Foreign Agent');
    await repo.upsertInstallation(upsertInput({ agentId: foreignAgent, repoGithubId: 203, repo: 'x/y' }));

    const mine = await repo.listInstallations(ws);
    expect(mine.some((i) => i.installation.repo === 'x/y')).toBe(false);
    expect(mine.find((i) => i.installation.repo === 'acme/list-a')!.agentName).toBe('Agent A');
    expect((await repo.listInstallations(ws, agentB)).every((i) => i.installation.agent_id === agentB)).toBe(true);
    expect(await repo.listInstallations(foreign!.id)).toHaveLength(1);
  });

  it('recordRun writes the ci_run and a source=ci agent_run linked to each other (AC-87)', async () => {
    const inst = await install({ repoGithubId: 204 });
    const run = runInsert(inst.id);

    expect(await repo.recordRun(run, agentRunInsert())).toBe('inserted');

    const [ci] = await ciRunsOf(run.github_run_id);
    expect(ci).toMatchObject({
      source: 'ci',
      status: 'succeeded',
      verdict: 'passed',
      ciInstallationId: inst.id,
      workspaceId: ws,
      prNumber: 7,
      findingsCount: 2,
    });
    const [ar] = await pg.handle.db.select().from(t.agentRuns).where(eq(t.agentRuns.id, ci!.agentRunId!));
    expect(ar).toMatchObject({
      source: 'ci',
      status: 'done',
      agentId: agentA,
      prId: null,
      provider: 'openrouter',
      findingsCount: 2,
      durationMs: 3000,
      costUsd: 0.02,
    });
    expect(ar!.ranAt.toISOString()).toBe('2026-12-18T10:00:00.000Z');
  });

  it('recordRun links pr_id to an existing PR row and maps failed / no_findings statuses', async () => {
    const inst = await install({ repoGithubId: 205 });
    const [r] = await pg.handle.db
      .insert(t.repos)
      .values({ workspaceId: ws, owner: 'acme', name: 'prlink', fullName: 'acme/prlink' })
      .returning();
    const [pr] = await pg.handle.db
      .insert(t.pullRequests)
      .values({ workspaceId: ws, repoId: r!.id, number: 7, title: 't', author: 'a', branch: 'b', base: 'main', headSha: 's' })
      .returning();

    const failed = runInsert(inst.id, { verdict: 'failed', findings_count: null });
    await repo.recordRun(failed, agentRunInsert({ prId: pr!.id, status: 'failed', error: 'The CI workflow run failed' }));
    const clean = runInsert(inst.id, { findings_count: 0 });
    await repo.recordRun(clean, agentRunInsert({ prId: null }));

    const [f] = await ciRunsOf(failed.github_run_id);
    expect(f!.status).toBe('failed');
    const [far] = await pg.handle.db.select().from(t.agentRuns).where(eq(t.agentRuns.id, f!.agentRunId!));
    expect(far).toMatchObject({ prId: pr!.id, status: 'failed', error: 'The CI workflow run failed' });

    const [c] = await ciRunsOf(clean.github_run_id);
    expect(c!.status).toBe('no_findings');
    const [car] = await pg.handle.db.select().from(t.agentRuns).where(eq(t.agentRuns.id, c!.agentRunId!));
    expect(car!.prId).toBeNull();
  });

  it('recordRun is idempotent on github_run_id: two parallel calls leave one ci_run and one agent_run', async () => {
    const inst = await install({ repoGithubId: 206 });
    const run = runInsert(inst.id);
    const before = (await pg.handle.db.select().from(t.agentRuns).where(eq(t.agentRuns.source, 'ci'))).length;

    const outcomes = await Promise.all([
      repo.recordRun(run, agentRunInsert()),
      repo.recordRun(run, agentRunInsert()),
    ]);

    expect(outcomes.slice().sort()).toEqual(['inserted', 'known']);
    expect(await ciRunsOf(run.github_run_id)).toHaveLength(1);
    const after = (await pg.handle.db.select().from(t.agentRuns).where(eq(t.agentRuns.source, 'ci'))).length;
    expect(after - before).toBe(1);
    expect(await repo.recordRun(run, agentRunInsert())).toBe('known');
  });

  it('a failing agent_runs insert rolls back the ci_runs row', async () => {
    const inst = await install({ repoGithubId: 207 });
    const run = runInsert(inst.id);

    // a non-uuid agent id makes the agent_runs insert fail after the ci_runs insert
    await expect(repo.recordRun(run, agentRunInsert({ agentId: 'not-a-uuid' }))).rejects.toThrow();

    expect(await ciRunsOf(run.github_run_id)).toHaveLength(0);
    expect(await repo.knownRunIds([run.github_run_id])).toEqual(new Set());
  });

  it('knownRunIds returns only the recorded ids; empty input is empty', async () => {
    const inst = await install({ repoGithubId: 208 });
    const run = runInsert(inst.id);
    await repo.recordRun(run, agentRunInsert());

    expect(await repo.knownRunIds([run.github_run_id, 777_777])).toEqual(new Set([run.github_run_id]));
    expect(await repo.knownRunIds([])).toEqual(new Set());
  });

  it('repoLearnings returns only repo-scoped learnings of the given repo (AC-56, R8)', async () => {
    const mkRepo = async (name: string) => {
      const [r] = await pg.handle.db
        .insert(t.repos)
        .values({ workspaceId: ws, owner: 'acme', name, fullName: `acme/${name}` })
        .returning();
      return r!.id;
    };
    const mine = await mkRepo('learn-mine');
    const other = await mkRepo('learn-other');
    const mem = (content: string, over: Partial<typeof t.memory.$inferInsert>) =>
      pg.handle.db
        .insert(t.memory)
        .values({ workspaceId: ws, repoId: mine, scope: 'repo', kind: 'learning', content, ...over });
    await mem('LEARN-MINE', { confidence: 0.9 });
    await mem('NOT-A-LEARNING', { kind: 'convention' });
    await mem('OTHER-REPO', { repoId: other });
    await mem('NULL-REPO', { repoId: null });
    await mem('GLOBAL-SCOPE', { scope: 'global' });

    const got = await repo.repoLearnings(ws, mine);

    expect(got.map((l) => l.content)).toEqual(['LEARN-MINE']);
    expect(got[0]).toMatchObject({ confidence: 0.9 });
    expect(await repo.repoLearnings(ws, other)).toEqual([
      expect.objectContaining({ content: 'OTHER-REPO' }),
    ]);
  });

  it('listRuns is newest first and scoped to the workspace; setLastIngested persists', async () => {
    const inst = await install({ repoGithubId: 209, repo: 'acme/ordering' });
    const older = runInsert(inst.id, { ran_at: '2020-01-01T00:00:00.000Z' });
    const newer = runInsert(inst.id, { ran_at: '2030-01-01T00:00:00.000Z' });
    await repo.recordRun(older, agentRunInsert());
    await repo.recordRun(newer, agentRunInsert());

    const all = await repo.listRuns(ws, 1000);
    const ids = all.map((r) => r.github_run_id);
    expect(ids.indexOf(newer.github_run_id)).toBeLessThan(ids.indexOf(older.github_run_id));
    expect(all.find((r) => r.github_run_id === newer.github_run_id)).toMatchObject({
      agent: 'Agent A',
      duration_s: 3,
      source: 'ci',
    });
    expect(await repo.listRuns(ws, 2)).toHaveLength(2);
    const [foreign] = await pg.handle.db.insert(t.workspaces).values({ name: 'Foreign runs' }).returning();
    expect(await repo.listRuns(foreign!.id, 100)).toEqual([]);

    const at = new Date('2026-12-18T12:00:00.000Z');
    await repo.setLastIngested(inst.id, at);
    const overview = await repo.overview(ws, agentA);
    const row = overview.installations.find((i) => i.id === inst.id)!;
    expect(row.last_ingested_at).toBe(at.toISOString());
    expect(row.last_run).toMatchObject({ verdict: 'passed', ran_at: '2030-01-01T00:00:00.000Z' });
    expect(overview.active_repos).toBe(overview.installations.length);
    expect(overview.runs.length).toBeLessThanOrEqual(10);
  });
});
