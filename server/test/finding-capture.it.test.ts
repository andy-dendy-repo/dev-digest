import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { startPg, dockerAvailable, type PgFixture } from './helpers/pg.js';
import { buildTestApp } from './helpers/app.js';
import {
  insertAgent,
  insertRepoAndPr,
  insertReviewWithFindings,
  insertRun,
  insertWorkspace,
  type FindingSeed,
} from './helpers/multi-agent.js';
import { loadConfig } from '../src/platform/config.js';
import { seed } from '../src/db/seed.js';
import { MockEmbedder, MockGitClient, MockLLMProvider } from '../src/adapters/mocks.js';
import * as t from '../src/db/schema.js';

/**
 * SPEC-03 T8 (AC-33..AC-39): POST /findings/:id/learn and /eval-case against the
 * real app and Postgres. No model call is ever made. Needs Docker.
 */

const hasDocker = await dockerAvailable();
const d = hasDocker ? describe : describe.skip;

const config = () => loadConfig({ ...process.env, NODE_ENV: 'test' } as NodeJS.ProcessEnv);

/** Git that cannot produce a diff: forces the stored `pr_files` patches. */
class FailingGit extends MockGitClient {
  override async diff(): Promise<never> {
    throw new Error('git is down');
  }
}

const PATCH = [
  '@@ -1,3 +1,4 @@',
  ' a',
  '+first-hunk-line',
  ' b',
  ' c',
  '@@ -50,3 +51,4 @@',
  ' x',
  '+second-hunk-line',
  ' y',
  ' z',
].join('\n');

d('finding capture routes (Testcontainers pg)', () => {
  let pg: PgFixture;
  let app: FastifyInstance;
  let llm: MockLLMProvider;
  let wsId: string;

  beforeAll(async () => {
    pg = await startPg();
    await seed(pg.handle.db);
    const [ws] = await pg.handle.db.select().from(t.workspaces);
    wsId = ws!.id;
    llm = new MockLLMProvider('openai', { structured: {} });
    app = await buildTestApp({
      config: config(),
      db: pg.handle.db,
      overrides: { embedder: new MockEmbedder(), git: new FailingGit(), llm: { openai: llm } },
    });
  });
  afterAll(async () => {
    await app?.close();
    await pg?.stop();
  });

  /** A PR (with the two-hunk patch for src/a.ts), an agent, a run and one finding. */
  async function setup(finding: FindingSeed = {}, opts: { workspaceId?: string; patch?: boolean } = {}) {
    const db = pg.handle.db;
    const workspaceId = opts.workspaceId ?? wsId;
    const { repo, pr } = await insertRepoAndPr(db, workspaceId, { number: 482 });
    if (opts.patch !== false) {
      await db.insert(t.prFiles).values({ prId: pr.id, path: 'src/a.ts', additions: 2, deletions: 0, patch: PATCH });
    }
    const agent = await insertAgent(db, workspaceId, 'Security');
    const run = await insertRun(db, { workspaceId, agentId: agent.id, prId: pr.id });
    const { findings } = await insertReviewWithFindings(db, {
      workspaceId, prId: pr.id, agentId: agent.id, runId: run.id,
      findings: [{ file: 'src/a.ts', startLine: 52, endLine: 52, severity: 'CRITICAL', title: 'Leaky', rationale: 'Because it leaks.', ...finding }],
    });
    return { db, repo, pr, agent, run, finding: findings[0]! };
  }

  const post = (path: string) => app.inject({ method: 'POST', url: path });
  const memoryFor = (findingId: string) =>
    pg.handle.db
      .select()
      .from(t.memory)
      .where(sql`${t.memory.sources} @> ${JSON.stringify([{ finding_id: findingId }])}::jsonb`);
  const evalCasesFor = (findingId: string) =>
    pg.handle.db.select().from(t.evalCases).where(sql`${t.evalCases.inputMeta}->>'finding_id' = ${findingId}`);

  describe('POST /findings/:id/learn', () => {
    it('stores one learning with its sources, then dedupes with created:false and no new row', async () => {
      const s = await setup();
      const first = await post(`/findings/${s.finding.id}/learn`);
      expect(first.statusCode).toBe(200);
      const { memory_id, created } = first.json();
      expect(created).toBe(true);

      const rows = await memoryFor(s.finding.id);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        id: memory_id,
        workspaceId: wsId,
        repoId: s.repo.id,
        scope: 'repo',
        kind: 'learning',
        content: 'Leaky\n\nBecause it leaks.',
      });
      expect(rows[0]!.sources).toEqual([
        { context: 'multi-agent-review', pr: 482, finding_id: s.finding.id, run_id: s.run.id, agent_id: s.agent.id, pr_id: s.pr.id },
      ]);

      const second = await post(`/findings/${s.finding.id}/learn`);
      expect(second.statusCode).toBe(200);
      expect(second.json()).toEqual({ memory_id, created: false });
      expect(await memoryFor(s.finding.id)).toHaveLength(1);
    });

    it('a different finding gets its own learning', async () => {
      const a = await setup();
      const b = await setup();
      const ra = (await post(`/findings/${a.finding.id}/learn`)).json();
      const rb = (await post(`/findings/${b.finding.id}/learn`)).json();
      expect(rb.created).toBe(true);
      expect(rb.memory_id).not.toBe(ra.memory_id);
    });

    it('404s for an unknown finding and for a finding of another workspace, storing nothing', async () => {
      const other = await insertWorkspace(pg.handle.db);
      const foreign = await setup({}, { workspaceId: other.id });
      const res = await post(`/findings/${foreign.finding.id}/learn`);
      expect(res.statusCode).toBe(404);
      expect(await memoryFor(foreign.finding.id)).toHaveLength(0);
      expect((await post('/findings/00000000-0000-0000-0000-000000000000/learn')).statusCode).toBe(404);
    });
  });

  describe('POST /findings/:id/eval-case', () => {
    it('creates an agent eval case from the stored patch hunk (git failing), then dedupes', async () => {
      const s = await setup();
      const first = await post(`/findings/${s.finding.id}/eval-case`);
      expect(first.statusCode).toBe(200);
      const { eval_case_id, created } = first.json();
      expect(created).toBe(true);

      const rows = await evalCasesFor(s.finding.id);
      expect(rows).toHaveLength(1);
      const row = rows[0]!;
      expect(row).toMatchObject({ id: eval_case_id, workspaceId: wsId, ownerKind: 'agent', ownerId: s.agent.id, name: 'Leaky' });
      // only the hunk that contains line 52 is stored
      expect(row.inputDiff).toContain('second-hunk-line');
      expect(row.inputDiff).not.toContain('first-hunk-line');
      expect(row.inputMeta).toMatchObject({
        source: 'multi-agent-review', finding_id: s.finding.id, run_id: s.run.id, pr_id: s.pr.id,
      });
      expect(row.expectedOutput).toEqual({
        severity: 'CRITICAL',
        category: 'bug',
        title: 'Leaky',
        file: 'src/a.ts',
        start_line: 52,
        end_line: 52,
        rationale: 'Because it leaks.',
        suggestion: 'fix it',
      });

      const second = await post(`/findings/${s.finding.id}/eval-case`);
      expect(second.statusCode).toBe(200);
      expect(second.json()).toEqual({ eval_case_id, created: false });
      expect(await evalCasesFor(s.finding.id)).toHaveLength(1);
    });

    it('a finding outside every hunk stores the whole file diff (AC-35)', async () => {
      const s = await setup({ startLine: 999, endLine: 999 });
      const res = await post(`/findings/${s.finding.id}/eval-case`);
      expect(res.statusCode).toBe(200);
      const [row] = await evalCasesFor(s.finding.id);
      expect(row!.inputDiff).toContain('first-hunk-line');
      expect(row!.inputDiff).toContain('second-hunk-line');
    });

    it('422 agent_missing when the agent was deleted; nothing is stored', async () => {
      const s = await setup();
      await s.db.delete(t.agents).where(eq(t.agents.id, s.agent.id));
      const res = await post(`/findings/${s.finding.id}/eval-case`);
      expect(res.statusCode).toBe(422);
      expect(res.json().error.code).toBe('agent_missing');
      expect(await evalCasesFor(s.finding.id)).toHaveLength(0);
    });

    it('an existing eval case is returned even after its agent was deleted (existing record is checked before the agent)', async () => {
      const s = await setup();
      const first = (await post(`/findings/${s.finding.id}/eval-case`)).json();
      await s.db.delete(t.agents).where(eq(t.agents.id, s.agent.id));
      const again = await post(`/findings/${s.finding.id}/eval-case`);
      expect(again.statusCode).toBe(200);
      expect(again.json()).toEqual({ eval_case_id: first.eval_case_id, created: false });
    });

    it('422 diff_unavailable when the PR has no patch for the finding\'s file and git fails', async () => {
      const noPatch = await setup({}, { patch: false });
      const res = await post(`/findings/${noPatch.finding.id}/eval-case`);
      expect(res.statusCode).toBe(422);
      expect(res.json().error.code).toBe('diff_unavailable');
      expect(await evalCasesFor(noPatch.finding.id)).toHaveLength(0);

      // a patch exists, but for another file
      const otherFile = await setup({ file: 'src/not-in-diff.ts' });
      const res2 = await post(`/findings/${otherFile.finding.id}/eval-case`);
      expect(res2.statusCode).toBe(422);
      expect(res2.json().error.code).toBe('diff_unavailable');
    });

    it('404s for an unknown finding and for a finding of another workspace, storing nothing', async () => {
      const other = await insertWorkspace(pg.handle.db);
      const foreign = await setup({}, { workspaceId: other.id });
      expect((await post(`/findings/${foreign.finding.id}/eval-case`)).statusCode).toBe(404);
      expect(await evalCasesFor(foreign.finding.id)).toHaveLength(0);
      expect((await post('/findings/00000000-0000-0000-0000-000000000000/eval-case')).statusCode).toBe(404);
    });
  });

  it('never calls a model', async () => {
    expect(llm.calls).toEqual([]);
  });
});
