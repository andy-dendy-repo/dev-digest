import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import type { AgentEstimate, MultiAgentRun, MultiAgentRunSummary, Review } from '@devdigest/shared';
import { startPg, dockerAvailable, type PgFixture } from './helpers/pg.js';
import { waitForPrRuns } from './helpers/runs.js';
import { buildTestApp } from './helpers/app.js';
import {
  insertAgent,
  insertParent,
  insertRepoAndPr,
  insertReviewWithFindings,
  insertRun,
  insertWorkspace,
} from './helpers/multi-agent.js';
import { loadConfig } from '../src/platform/config.js';
import { seed } from '../src/db/seed.js';
import { MockEmbedder, MockGitClient, MockLLMProvider } from '../src/adapters/mocks.js';
import * as t from '../src/db/schema.js';

/**
 * SPEC-03 T7 (AC-1..4, AC-12, AC-15..21, AC-31, AC-32): the multi-agent read routes
 * and run estimates, through the real app and Postgres. Needs Docker.
 */

const hasDocker = await dockerAvailable();
const d = hasDocker ? describe : describe.skip;

const config = () => loadConfig({ ...process.env, NODE_ENV: 'test' } as NodeJS.ProcessEnv);

const DIFF = `diff --git a/src/config.ts b/src/config.ts
--- a/src/config.ts
+++ b/src/config.ts
@@ -10,3 +10,4 @@
   port: 3000,
+  stripeKey: "sk_live_xxx",
   redisUrl: x,`;

const REVIEW: Review = {
  verdict: 'request_changes',
  summary: 'Hardcoded Stripe secret introduced.',
  score: 42,
  findings: [
    {
      id: 'f-valid',
      severity: 'CRITICAL',
      category: 'security',
      title: 'Hardcoded Stripe secret key',
      file: 'src/config.ts',
      start_line: 11,
      end_line: 11,
      rationale: 'A live Stripe key is committed in source.',
      suggestion: 'Move the key to an environment variable.',
      confidence: 0.95,
      kind: 'finding',
    },
  ],
};

const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000);
const MISSING = '00000000-0000-0000-0000-000000000000';

d('multi-agent runs routes (Testcontainers pg)', () => {
  let pg: PgFixture;
  let app: FastifyInstance;
  let llm: MockLLMProvider;
  let wsId: string;

  beforeAll(async () => {
    pg = await startPg();
    await seed(pg.handle.db);
    const [ws] = await pg.handle.db.select().from(t.workspaces);
    wsId = ws!.id;
    llm = new MockLLMProvider('openai', { structured: REVIEW });
    // The app is built first: the boot reaper fails any `running` run it finds.
    app = await buildTestApp({
      config: config(),
      db: pg.handle.db,
      overrides: { embedder: new MockEmbedder(), git: new MockGitClient({ diff: DIFF }), llm: { openai: llm } },
    });
  });
  afterAll(async () => {
    await app?.close();
    await pg?.stop();
  });

  const get = async <T>(url: string) => {
    const res = await app.inject({ method: 'GET', url });
    return { status: res.statusCode, body: res.json() as T };
  };

  it('POST with 3 agentIds creates a parent; GET detail returns 3 columns A-Z with findings, groups and takes, with no model call on reads', async () => {
    const db = pg.handle.db;
    const { pr } = await insertRepoAndPr(db, wsId, { number: 482 });
    await db.insert(t.prFiles).values({
      prId: pr.id, path: 'src/config.ts', additions: 1, deletions: 0,
      patch: '@@ -10,3 +10,4 @@\n   port: 3000,\n+  stripeKey: "sk_live_xxx",\n   redisUrl: x,',
    });
    const zeta = await insertAgent(db, wsId, 'Zeta');
    const alpha = await insertAgent(db, wsId, 'Alpha');
    const mid = await insertAgent(db, wsId, 'Mid');

    const post = await app.inject({
      method: 'POST',
      url: `/pulls/${pr.id}/review`,
      // a duplicated id counts once
      payload: { agentIds: [zeta.id, alpha.id, mid.id, alpha.id] },
    });
    expect(post.statusCode).toBe(200);
    const body = post.json();
    expect(body.runs).toHaveLength(3);
    expect(typeof body.multi_agent_run_id).toBe('string');

    await waitForPrRuns(db, pr.id, { expected: 3 });
    expect(llm.calls.filter((c) => c.method === 'completeStructured').length).toBeGreaterThanOrEqual(3);
    const callsBeforeReads = llm.calls.length;

    const { status, body: run } = await get<MultiAgentRun>(`/multi-agent-runs/${body.multi_agent_run_id}`);
    expect(status).toBe(200);
    expect(run).toMatchObject({ id: body.multi_agent_run_id, pr_id: pr.id, pr_number: 482, agent_count: 3, status: 'done', failed_count: 0 });
    expect(run.columns.map((c) => c.agent_name)).toEqual(['Alpha', 'Mid', 'Zeta']);
    for (const col of run.columns) {
      expect(col.status).toBe('done');
      expect(col.findings).toHaveLength(1);
      expect(col.findings[0]).toMatchObject({ file: 'src/config.ts', start_line: 11, severity: 'CRITICAL' });
    }
    // all three agents flagged the same place with the same severity: one agreeing group
    expect(run.groups).toHaveLength(1);
    expect(run.groups[0]).toMatchObject({ file: 'src/config.ts', line: 11, conflict: false });
    expect(run.groups[0]!.members).toHaveLength(3);
    expect(run.groups[0]!.takes.map((x) => [x.agent_name, x.take])).toEqual([
      ['Alpha', 'CRITICAL'],
      ['Mid', 'CRITICAL'],
      ['Zeta', 'CRITICAL'],
    ]);
    const known = run.columns.map((c) => c.cost_usd).filter((c): c is number => c !== null);
    if (known.length === 0) expect(run.total_cost_usd).toBeNull();
    else expect(run.total_cost_usd).toBeCloseTo(known.reduce((a, b) => a + b, 0), 10);

    const list = await get<MultiAgentRunSummary[]>('/multi-agent-runs');
    expect(list.body.find((r) => r.id === body.multi_agent_run_id)).toMatchObject({ agent_count: 3, status: 'done' });
    await get('/run-estimates');
    expect(llm.calls).toHaveLength(callsBeforeReads);

    // AC-12: the children are ordinary runs of the PR
    const runs = await get<{ run_id: string }[]>(`/pulls/${pr.id}/runs`);
    expect(runs.body.map((r) => r.run_id).sort()).toEqual(body.runs.map((r: { run_id: string }) => r.run_id).sort());
  });

  it('a single agentId or one id in agentIds creates no parent; an unknown id 404s and creates nothing (AC-2, AC-3)', async () => {
    const db = pg.handle.db;
    const { pr } = await insertRepoAndPr(db, wsId, { number: 483 });
    await db.insert(t.prFiles).values({
      prId: pr.id, path: 'src/config.ts', additions: 1, deletions: 0,
      patch: '@@ -10,3 +10,4 @@\n   port: 3000,\n+  stripeKey: "sk_live_xxx",\n   redisUrl: x,',
    });
    const a = await insertAgent(db, wsId, 'Solo');
    const parentsBefore = (await db.select().from(t.multiAgentRuns)).length;

    const one = await app.inject({ method: 'POST', url: `/pulls/${pr.id}/review`, payload: { agentIds: [a.id] } });
    expect(one.statusCode).toBe(200);
    expect(one.json().multi_agent_run_id).toBeNull();
    const single = await app.inject({ method: 'POST', url: `/pulls/${pr.id}/review`, payload: { agentId: a.id } });
    expect(single.json().multi_agent_run_id).toBeNull();
    await waitForPrRuns(db, pr.id, { expected: 2 });

    const bad = await app.inject({ method: 'POST', url: `/pulls/${pr.id}/review`, payload: { agentIds: [a.id, MISSING] } });
    expect(bad.statusCode).toBe(404);
    expect(await db.select().from(t.multiAgentRuns)).toHaveLength(parentsBefore);
    expect(await db.select().from(t.agentRuns).where(eq(t.agentRuns.prId, pr.id))).toHaveLength(2);

    // AC-9: an empty or oversized list is rejected (this app's validation envelope is 422)
    for (const agentIds of [[], Array.from({ length: 21 }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`)]) {
      const invalid = await app.inject({ method: 'POST', url: `/pulls/${pr.id}/review`, payload: { agentIds } });
      expect(invalid.statusCode).toBe(422);
      expect(invalid.json().error.code).toBe('validation_error');
    }
    expect(await db.select().from(t.multiAgentRuns)).toHaveLength(parentsBefore);
    expect(await db.select().from(t.agentRuns).where(eq(t.agentRuns.prId, pr.id))).toHaveLength(2);
  });

  it('a non-uuid id in agentIds is rejected with 422 and creates no rows (F3)', async () => {
    const db = pg.handle.db;
    const { pr } = await insertRepoAndPr(db, wsId);
    const a = await insertAgent(db, wsId, 'UuidCheck');
    const parentsBefore = (await db.select().from(t.multiAgentRuns)).length;

    const res = await app.inject({ method: 'POST', url: `/pulls/${pr.id}/review`, payload: { agentIds: [a.id, 'nope'] } });

    expect(res.statusCode).toBe(422);
    expect(await db.select().from(t.multiAgentRuns)).toHaveLength(parentsBefore);
    expect(await db.select().from(t.agentRuns).where(eq(t.agentRuns.prId, pr.id))).toHaveLength(0);
  });

  it('a failure creating a child run leaves no parent behind (F4)', async () => {
    const db = pg.handle.db;
    const { pr } = await insertRepoAndPr(db, wsId);
    const a = await insertAgent(db, wsId, 'AtomicA');
    const b = await insertAgent(db, wsId, 'AtomicB');
    const parentsBefore = (await db.select().from(t.multiAgentRuns)).length;
    // Make the insert of the SECOND child fail inside Postgres, whatever the code path.
    await db.execute(sql.raw(`create or replace function t_fail_child() returns trigger as $$ begin if new.agent_id = '${b.id}' then raise exception 'forced child insert failure'; end if; return new; end; $$ language plpgsql`));
    await db.execute(sql.raw('create trigger t_fail_child_trg before insert on agent_runs for each row execute function t_fail_child()'));
    try {
      const res = await app.inject({ method: 'POST', url: `/pulls/${pr.id}/review`, payload: { agentIds: [a.id, b.id] } });
      expect(res.statusCode).toBeGreaterThanOrEqual(400);
    } finally {
      await db.execute(sql.raw('drop trigger if exists t_fail_child_trg on agent_runs'));
      await db.execute(sql.raw('drop function if exists t_fail_child()'));
    }
    expect(await db.select().from(t.multiAgentRuns)).toHaveLength(parentsBefore);
    expect(await db.select().from(t.agentRuns).where(eq(t.agentRuns.prId, pr.id))).toHaveLength(0);
  });

  it('derives status and totals from the children: running while any runs; max duration of finished, sum of known costs; only `failed` counts as failed (AC-17, AC-18)', async () => {
    const db = pg.handle.db;
    const { pr } = await insertRepoAndPr(db, wsId);
    const [run, done, failed, cancelled, unknown] = await Promise.all(
      ['Epsilon', 'Zeta2', 'Eta', 'Theta', 'Iota'].map((n) => insertAgent(db, wsId, n)),
    );
    const parent = await insertParent(db, wsId, pr.id);
    const base = { workspaceId: wsId, prId: pr.id, parentId: parent.id };
    const running = await insertRun(db, { ...base, agentId: run!.id, status: 'running', durationMs: 99_999 });
    await insertRun(db, { ...base, agentId: done!.id, status: 'done', durationMs: 400, costUsd: 0.4 });
    await insertRun(db, { ...base, agentId: failed!.id, status: 'failed', durationMs: 700, costUsd: null, error: 'boom' });
    await insertRun(db, { ...base, agentId: cancelled!.id, status: 'cancelled', durationMs: 100, costUsd: 0.1 });
    // a null stored status is reported as failed
    await insertRun(db, { ...base, agentId: unknown!.id, status: null });

    const before = (await get<MultiAgentRun>(`/multi-agent-runs/${parent.id}`)).body;
    expect(before).toMatchObject({ agent_count: 5, status: 'running', failed_count: 2, total_duration_ms: 700 });
    expect(before.total_cost_usd).toBeCloseTo(0.5, 10);
    expect(before.columns.map((c) => [c.agent_name, c.status])).toEqual([
      ['Epsilon', 'running'],
      ['Eta', 'failed'],
      ['Iota', 'failed'],
      ['Theta', 'cancelled'],
      ['Zeta2', 'done'],
    ]);
    expect(before.columns.find((c) => c.agent_name === 'Eta')!.error).toBe('boom');

    // AC-12: a running child shows up in the PR's active runs and history
    const active = await get<{ run_id: string }[]>(`/pulls/${pr.id}/runs/active`);
    expect(active.body.map((r) => r.run_id)).toEqual([running.id]);
    expect((await get<unknown[]>(`/pulls/${pr.id}/runs`)).body).toHaveLength(5);

    // the list agrees with the detail
    const listed = (await get<MultiAgentRunSummary[]>('/multi-agent-runs')).body.find((r) => r.id === parent.id);
    expect(listed).toMatchObject({ agent_count: 5, failed_count: 2, status: 'running', total_duration_ms: 700 });

    // once the last child finishes the parent is done and the duration includes it
    await db.update(t.agentRuns).set({ status: 'done', durationMs: 800, costUsd: 0.25 }).where(eq(t.agentRuns.id, running.id));
    const after = (await get<MultiAgentRun>(`/multi-agent-runs/${parent.id}`)).body;
    expect(after).toMatchObject({ status: 'done', total_duration_ms: 800, failed_count: 2 });
    expect(after.total_cost_usd).toBeCloseTo(0.75, 10);
  });

  it('totals are null when nothing is known: a lone running child, or no costs (AC-18)', async () => {
    const db = pg.handle.db;
    const { pr } = await insertRepoAndPr(db, wsId);
    const agent = await insertAgent(db, wsId, 'Lone');
    const parent = await insertParent(db, wsId, pr.id);
    await insertRun(db, { workspaceId: wsId, prId: pr.id, parentId: parent.id, agentId: agent.id, status: 'running' });
    const run = (await get<MultiAgentRun>(`/multi-agent-runs/${parent.id}`)).body;
    expect(run).toMatchObject({ status: 'running', total_duration_ms: null, total_cost_usd: null, failed_count: 0 });
    expect(run.groups).toEqual([]);
  });

  it('groups findings across agents: a CRITICAL/WARNING split or a silent agent is a conflict, failed agents are no_result, deleted agents sort last', async () => {
    const db = pg.handle.db;
    const { pr } = await insertRepoAndPr(db, wsId);
    const alpha = await insertAgent(db, wsId, 'Alpha');
    const beta = await insertAgent(db, wsId, 'Beta');
    const gamma = await insertAgent(db, wsId, 'Gamma');
    const gone = await insertAgent(db, wsId, 'Aaa-gone');
    const parent = await insertParent(db, wsId, pr.id);
    const base = { workspaceId: wsId, prId: pr.id, parentId: parent.id };

    const flag = async (agent: { id: string }, findings: Parameters<typeof insertReviewWithFindings>[1]['findings']) => {
      const run = await insertRun(db, { ...base, agentId: agent.id });
      await insertReviewWithFindings(db, { workspaceId: wsId, prId: pr.id, agentId: agent.id, runId: run.id, findings });
    };
    const bug = { file: 'src/b.ts', startLine: 20, severity: 'WARNING' as const, category: 'bug', title: 'Null deref' };
    await flag(alpha, [{ file: 'src/a.ts', startLine: 10, severity: 'CRITICAL', category: 'security', title: 'Hardcoded key' }, bug]);
    await flag(beta, [{ file: 'src/a.ts', startLine: 10, severity: 'WARNING', category: 'security', title: 'Hardcoded key' }, bug]);
    await flag(gamma, [bug]);
    await insertRun(db, { ...base, agentId: gone.id, status: 'failed', error: 'timeout' });
    await db.delete(t.agents).where(eq(t.agents.id, gone.id));

    const run = (await get<MultiAgentRun>(`/multi-agent-runs/${parent.id}`)).body;
    expect(run.columns.map((c) => c.agent_name)).toEqual(['Alpha', 'Beta', 'Gamma', null]);
    expect(run.columns[3]).toMatchObject({ agent_id: null, status: 'failed', findings: [] });

    expect(run.groups).toHaveLength(2);
    const [conflict, agree] = run.groups;
    // conflicts first
    expect(conflict).toMatchObject({ file: 'src/a.ts', line: 10, conflict: true });
    expect(conflict!.takes.map((x) => [x.agent_name, x.take])).toEqual([
      ['Alpha', 'CRITICAL'],
      ['Beta', 'WARNING'],
      ['Gamma', 'did_not_flag'],
      [null, 'no_result'],
    ]);
    expect(agree).toMatchObject({ file: 'src/b.ts', line: 20, conflict: false });
    expect(agree!.members).toHaveLength(3);
    expect(agree!.takes.map((x) => x.take)).toEqual(['WARNING', 'WARNING', 'WARNING', 'no_result']);
  });

  it('404s for a run of another workspace and for an unknown id, with the not-found envelope (AC-20)', async () => {
    const db = pg.handle.db;
    const other = await insertWorkspace(db);
    const { pr } = await insertRepoAndPr(db, other.id);
    const foreign = await insertParent(db, other.id, pr.id);

    const res = await app.inject({ method: 'GET', url: `/multi-agent-runs/${foreign.id}` });
    expect(res.statusCode).toBe(404);
    expect(res.json().error.message).toBe('Multi-agent run not found');
    expect((await app.inject({ method: 'GET', url: `/multi-agent-runs/${MISSING}` })).statusCode).toBe(404);
  });

  it('the list is the 10 newest runs of the workspace, newest first, never a foreign one (AC-16)', async () => {
    const db = pg.handle.db;
    const other = await insertWorkspace(db);
    const { pr: foreignPr } = await insertRepoAndPr(db, other.id);
    const { pr } = await insertRepoAndPr(db, wsId, { number: 9001, title: 'Listed' });
    const hour = 3_600_000;
    const parents = [];
    // future timestamps: these 12 are the newest whatever else the DB holds
    for (let i = 0; i < 12; i++) parents.push(await insertParent(db, wsId, pr.id, new Date(Date.now() + (i + 1) * hour)));
    await insertParent(db, other.id, foreignPr.id, new Date(Date.now() + 100 * hour));

    const list = (await get<MultiAgentRunSummary[]>('/multi-agent-runs')).body;
    expect(list).toHaveLength(10);
    expect(list.map((r) => r.id)).toEqual(parents.slice(2).reverse().map((p) => p.id));
    expect(list[0]).toMatchObject({ pr_id: pr.id, pr_number: 9001, pr_title: 'Listed', agent_count: 0, failed_count: 0 });
  });

  describe('GET /run-estimates', () => {
    it('averages only the last 20 done runs per agent; unknown figures are null (AC-31, AC-32)', async () => {
      const db = pg.handle.db;
      const { pr } = await insertRepoAndPr(db, wsId);
      const busy = await insertAgent(db, wsId, 'EstBusy');
      const fresh = await insertAgent(db, wsId, 'EstFresh');
      const costless = await insertAgent(db, wsId, 'EstCostless');

      await insertRun(db, { workspaceId: wsId, agentId: busy.id, prId: pr.id, durationMs: 1_000_000, costUsd: 100, ranAt: minutesAgo(500) });
      for (let i = 0; i < 20; i++) {
        await insertRun(db, { workspaceId: wsId, agentId: busy.id, prId: pr.id, durationMs: 100, costUsd: 0.5, ranAt: minutesAgo(100 - i) });
      }
      await insertRun(db, { workspaceId: wsId, agentId: busy.id, prId: pr.id, status: 'failed', durationMs: 5, ranAt: minutesAgo(1) });
      await insertRun(db, { workspaceId: wsId, agentId: costless.id, prId: pr.id, durationMs: 300, costUsd: null });

      const { status, body } = await get<AgentEstimate[]>('/run-estimates');
      expect(status).toBe(200);
      const by = new Map(body.map((e) => [e.agent_id, e]));
      expect(by.get(busy.id)).toEqual({ agent_id: busy.id, runs: 20, avg_duration_ms: 100, avg_cost_usd: 0.5 });
      expect(by.get(fresh.id)).toEqual({ agent_id: fresh.id, runs: 0, avg_duration_ms: null, avg_cost_usd: null });
      expect(by.get(costless.id)).toEqual({ agent_id: costless.id, runs: 1, avg_duration_ms: 300, avg_cost_usd: null });
    });

    it('only lists the workspace\'s own agents', async () => {
      const db = pg.handle.db;
      const other = await insertWorkspace(db);
      const foreignAgent = await insertAgent(db, other.id, 'Foreign');
      const { body } = await get<AgentEstimate[]>('/run-estimates');
      expect(body.some((e) => e.agent_id === foreignAgent.id)).toBe(false);
    });
  });
});
