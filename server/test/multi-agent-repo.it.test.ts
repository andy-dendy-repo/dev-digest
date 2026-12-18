import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { eq } from 'drizzle-orm';
import { startPg, dockerAvailable, type PgFixture } from './helpers/pg.js';
import {
  insertAgent,
  insertParent,
  insertRepoAndPr,
  insertReviewWithFindings,
  insertRun,
  insertWorkspace,
} from './helpers/multi-agent.js';
import { ReviewRepository } from '../src/modules/reviews/repository.js';
import * as t from '../src/db/schema.js';

/**
 * SPEC-03 T3 (AC-15..19, AC-31..34, AC-38): the multi-agent and finding-capture
 * ports of the review repository, against real Postgres. Needs Docker.
 */

const hasDocker = await dockerAvailable();
const d = hasDocker ? describe : describe.skip;

const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000);

d('ReviewRepository multi-agent ports (Testcontainers pg)', () => {
  let pg: PgFixture;
  let repo: ReviewRepository;
  beforeAll(async () => {
    pg = await startPg();
    repo = new ReviewRepository(pg.handle.db);
  });
  afterAll(async () => {
    await pg?.stop();
  });

  it('createMultiAgentRun inserts a parent for the PR and returns its id', async () => {
    const db = pg.handle.db;
    const ws = await insertWorkspace(db);
    const { pr } = await insertRepoAndPr(db, ws.id);
    const id = await repo.createMultiAgentRun(ws.id, pr.id);
    const [row] = await db.select().from(t.multiAgentRuns).where(eq(t.multiAgentRuns.id, id));
    expect(row).toMatchObject({ workspaceId: ws.id, prId: pr.id });
  });

  describe('recentMultiAgentRuns', () => {
    it('is newest first, limited, workspace-scoped, with each parent\'s children figures', async () => {
      const db = pg.handle.db;
      const ws = await insertWorkspace(db);
      const other = await insertWorkspace(db);
      const { pr } = await insertRepoAndPr(db, ws.id, { number: 7, title: 'Seven' });
      const { pr: otherPr } = await insertRepoAndPr(db, other.id);
      const agent = await insertAgent(db, ws.id, 'A');

      const oldest = await insertParent(db, ws.id, pr.id, minutesAgo(30));
      const middle = await insertParent(db, ws.id, pr.id, minutesAgo(20));
      const newest = await insertParent(db, ws.id, pr.id, minutesAgo(10));
      await insertParent(db, other.id, otherPr.id, minutesAgo(1));
      await insertRun(db, {
        workspaceId: ws.id, agentId: agent.id, prId: pr.id, parentId: newest.id,
        status: 'done', durationMs: 500, costUsd: 0.5,
      });
      await insertRun(db, { workspaceId: ws.id, agentId: agent.id, prId: pr.id, parentId: newest.id, status: 'failed' });
      await insertRun(db, { workspaceId: ws.id, agentId: agent.id, prId: pr.id, parentId: middle.id, status: 'running' });

      const all = await repo.recentMultiAgentRuns(ws.id, 10);
      expect(all.map((r) => r.parent.id)).toEqual([newest.id, middle.id, oldest.id]);
      expect(all[0]!.parent).toMatchObject({ prId: pr.id, prNumber: 7, prTitle: 'Seven', repoId: pr.repoId });
      expect(all[0]!.children).toHaveLength(2);
      expect(all[0]!.children).toContainEqual({ status: 'done', durationMs: 500, costUsd: 0.5 });
      expect(all[1]!.children).toEqual([{ status: 'running', durationMs: null, costUsd: null }]);
      expect(all[2]!.children).toEqual([]);

      const limited = await repo.recentMultiAgentRuns(ws.id, 2);
      expect(limited.map((r) => r.parent.id)).toEqual([newest.id, middle.id]);

      expect(await repo.recentMultiAgentRuns((await insertWorkspace(db)).id, 10)).toEqual([]);
    });
  });

  describe('getMultiAgentRun', () => {
    it('returns the parent with children and their findings ordered by file then line; undefined for a foreign workspace', async () => {
      const db = pg.handle.db;
      const ws = await insertWorkspace(db);
      const other = await insertWorkspace(db);
      const { pr } = await insertRepoAndPr(db, ws.id);
      const agent = await insertAgent(db, ws.id, 'Security');
      const parent = await insertParent(db, ws.id, pr.id);
      const run = await insertRun(db, {
        workspaceId: ws.id, agentId: agent.id, prId: pr.id, parentId: parent.id,
        durationMs: 900, costUsd: 0.02, score: 71,
      });
      await insertReviewWithFindings(db, {
        workspaceId: ws.id, prId: pr.id, agentId: agent.id, runId: run.id,
        findings: [
          { file: 'b.ts', startLine: 1, title: 'b1' },
          { file: 'a.ts', startLine: 30, title: 'a30' },
          { file: 'a.ts', startLine: 5, title: 'a5' },
        ],
      });
      // a failed run with no review
      const failed = await insertRun(db, {
        workspaceId: ws.id, agentId: null, prId: pr.id, parentId: parent.id, status: 'failed', error: 'boom',
      });

      const found = await repo.getMultiAgentRun(ws.id, parent.id);
      expect(found!.parent.id).toBe(parent.id);
      expect(found!.children).toHaveLength(2);
      const ok = found!.children.find((c) => c.runId === run.id)!;
      expect(ok).toMatchObject({
        agentId: agent.id, agentName: 'Security', status: 'done', durationMs: 900, costUsd: 0.02, score: 71,
      });
      expect(ok.findings.map((f) => f.title)).toEqual(['a5', 'a30', 'b1']);
      const bad = found!.children.find((c) => c.runId === failed.id)!;
      expect(bad).toMatchObject({ agentId: null, agentName: null, status: 'failed', error: 'boom', findings: [] });

      expect(await repo.getMultiAgentRun(other.id, parent.id)).toBeUndefined();
      expect(await repo.getMultiAgentRun(ws.id, '00000000-0000-0000-0000-000000000000')).toBeUndefined();
    });
  });

  describe('runEstimates', () => {
    it('averages only each agent\'s last 20 done runs; null averages for an agent with no runs', async () => {
      const db = pg.handle.db;
      const ws = await insertWorkspace(db);
      const { pr } = await insertRepoAndPr(db, ws.id);
      const busy = await insertAgent(db, ws.id, 'Busy');
      const idle = await insertAgent(db, ws.id, 'Idle');

      // 21 done runs: the OLDEST is an outlier that must fall out of the window.
      await insertRun(db, {
        workspaceId: ws.id, agentId: busy.id, prId: pr.id, durationMs: 1_000_000, costUsd: 100, ranAt: minutesAgo(500),
      });
      for (let i = 0; i < 20; i++) {
        await insertRun(db, {
          workspaceId: ws.id, agentId: busy.id, prId: pr.id, durationMs: 100, costUsd: 0.5, ranAt: minutesAgo(100 - i),
        });
      }
      // newer runs that are not `done` do not count and do not push done ones out
      await insertRun(db, { workspaceId: ws.id, agentId: busy.id, prId: pr.id, status: 'failed', durationMs: 9, ranAt: minutesAgo(1) });
      await insertRun(db, { workspaceId: ws.id, agentId: busy.id, prId: pr.id, status: 'running', ranAt: minutesAgo(1) });

      const rows = await repo.runEstimates(ws.id);
      const byAgent = new Map(rows.map((r) => [r.agentId, r]));
      expect(byAgent.get(busy.id)).toEqual({ agentId: busy.id, runs: 20, avgDurationMs: 100, avgCostUsd: 0.5 });
      expect(byAgent.get(idle.id)).toEqual({ agentId: idle.id, runs: 0, avgDurationMs: null, avgCostUsd: null });
    });

    it('skips unknown (null) figures in the averages and rounds the duration; ignores other workspaces', async () => {
      const db = pg.handle.db;
      const ws = await insertWorkspace(db);
      const other = await insertWorkspace(db);
      const { pr } = await insertRepoAndPr(db, ws.id);
      const { pr: otherPr } = await insertRepoAndPr(db, other.id);
      const agent = await insertAgent(db, ws.id, 'Mixed');
      await insertAgent(db, other.id, 'Foreign');

      await insertRun(db, { workspaceId: ws.id, agentId: agent.id, prId: pr.id, durationMs: 100, costUsd: 0.1 });
      await insertRun(db, { workspaceId: ws.id, agentId: agent.id, prId: pr.id, durationMs: 201, costUsd: null });
      await insertRun(db, { workspaceId: ws.id, agentId: agent.id, prId: pr.id, durationMs: null, costUsd: 0.3 });
      // a done run of the same agent under a different PR counts too ("any PR")
      const { pr: pr2 } = await insertRepoAndPr(db, ws.id);
      await insertRun(db, { workspaceId: ws.id, agentId: agent.id, prId: pr2.id, durationMs: 300, costUsd: 0.2 });
      await insertRun(db, { workspaceId: other.id, agentId: null, prId: otherPr.id, durationMs: 5 });

      const rows = await repo.runEstimates(ws.id);
      expect(rows).toHaveLength(1);
      // durations 100, 201, 300 -> 200.33 -> 200; costs 0.1, 0.3, 0.2 -> 0.2
      expect(rows[0]).toMatchObject({ agentId: agent.id, runs: 4, avgDurationMs: 200 });
      expect(rows[0]!.avgCostUsd).toBeCloseTo(0.2, 10);
    });
  });

  describe('finding capture queries', () => {
    async function seedFinding() {
      const db = pg.handle.db;
      const ws = await insertWorkspace(db);
      const { repo: r, pr } = await insertRepoAndPr(db, ws.id, { number: 55 });
      const agent = await insertAgent(db, ws.id, 'Sec');
      const run = await insertRun(db, { workspaceId: ws.id, agentId: agent.id, prId: pr.id });
      const { findings } = await insertReviewWithFindings(db, {
        workspaceId: ws.id, prId: pr.id, agentId: agent.id, runId: run.id,
        findings: [{ title: 'T', rationale: 'R', severity: 'CRITICAL' }],
      });
      return { db, ws, r, pr, agent, run, finding: findings[0]! };
    }

    it('findingSource links the finding to its run, agent, PR, repo and workspace', async () => {
      const s = await seedFinding();
      const src = await repo.findingSource(s.finding.id);
      expect(src).toMatchObject({
        runId: s.run.id, agentId: s.agent.id, prId: s.pr.id, prNumber: 55, repoId: s.r.id, workspaceId: s.ws.id,
      });
      expect(src!.finding).toMatchObject({ id: s.finding.id, title: 'T', severity: 'CRITICAL' });
      expect(await repo.findingSource('00000000-0000-0000-0000-000000000000')).toBeUndefined();
    });

    it('findLearning finds the stored learning by finding id, within its workspace only', async () => {
      const s = await seedFinding();
      expect(await repo.findLearning(s.ws.id, s.finding.id)).toBeUndefined();
      const stored = await repo.insertLearning({
        workspaceId: s.ws.id,
        repoId: s.r.id,
        content: 'T\n\nR',
        sources: [{ context: 'multi-agent-review', pr: 55, finding_id: s.finding.id, run_id: s.run.id, agent_id: s.agent.id, pr_id: s.pr.id }],
      });
      expect(await repo.findLearning(s.ws.id, s.finding.id)).toEqual({ id: stored.id });
      expect(await repo.findLearning(s.ws.id, 'some-other-finding')).toBeUndefined();
      expect(await repo.findLearning((await insertWorkspace(s.db)).id, s.finding.id)).toBeUndefined();

      const [row] = await s.db.select().from(t.memory).where(eq(t.memory.id, stored.id));
      expect(row).toMatchObject({ scope: 'repo', kind: 'learning', repoId: s.r.id, content: 'T\n\nR' });
    });

    it('findEvalCase finds the stored eval case by finding id, within its workspace only', async () => {
      const s = await seedFinding();
      expect(await repo.findEvalCase(s.ws.id, s.finding.id)).toBeUndefined();
      const stored = await repo.insertEvalCase({
        workspaceId: s.ws.id,
        agentId: s.agent.id,
        name: 'T',
        inputDiff: '@@ -1 +1 @@',
        inputMeta: { source: 'multi-agent-review', finding_id: s.finding.id, run_id: s.run.id, pr_id: s.pr.id },
        expectedOutput: { title: 'T' },
      });
      expect(await repo.findEvalCase(s.ws.id, s.finding.id)).toEqual({ id: stored.id });
      expect(await repo.findEvalCase(s.ws.id, 'some-other-finding')).toBeUndefined();
      expect(await repo.findEvalCase((await insertWorkspace(s.db)).id, s.finding.id)).toBeUndefined();

      const [row] = await s.db.select().from(t.evalCases).where(eq(t.evalCases.id, stored.id));
      expect(row).toMatchObject({ ownerKind: 'agent', ownerId: s.agent.id, inputDiff: '@@ -1 +1 @@' });
    });
  });
});
