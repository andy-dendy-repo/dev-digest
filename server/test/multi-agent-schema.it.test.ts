import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import { startPg, dockerAvailable, type PgFixture } from './helpers/pg.js';
import { insertAgent, insertParent, insertRepoAndPr, insertRun, insertWorkspace } from './helpers/multi-agent.js';
import * as t from '../src/db/schema.js';

/**
 * SPEC-03 T2 (AC-2, AC-13, AC-14): `agent_runs.multi_agent_run_id` and the
 * delete semantics of the parent/child link. Needs Docker.
 */

const hasDocker = await dockerAvailable();
const d = hasDocker ? describe : describe.skip;

d('multi-agent schema (Testcontainers pg)', () => {
  let pg: PgFixture;
  beforeAll(async () => {
    pg = await startPg();
  });
  afterAll(async () => {
    await pg?.stop();
  });

  async function scenario() {
    const db = pg.handle.db;
    const ws = await insertWorkspace(db);
    const { pr } = await insertRepoAndPr(db, ws.id);
    const a1 = await insertAgent(db, ws.id, 'A1');
    const a2 = await insertAgent(db, ws.id, 'A2');
    const parent = await insertParent(db, ws.id, pr.id);
    const c1 = await insertRun(db, { workspaceId: ws.id, agentId: a1.id, prId: pr.id, parentId: parent.id });
    const c2 = await insertRun(db, { workspaceId: ws.id, agentId: a2.id, prId: pr.id, parentId: parent.id });
    return { db, ws, pr, parent, c1, c2 };
  }

  const link = async (runId: string) => {
    const [row] = await pg.handle.db
      .select({ id: t.agentRuns.id, parent: t.agentRuns.multiAgentRunId })
      .from(t.agentRuns)
      .where(eq(t.agentRuns.id, runId));
    return row;
  };

  it('children reference the parent; a run without a parent keeps a null link', async () => {
    const { db, ws, pr, parent, c1 } = await scenario();
    expect((await link(c1.id))!.parent).toBe(parent.id);
    const single = await insertRun(db, { workspaceId: ws.id, agentId: null, prId: pr.id });
    expect((await link(single.id))!.parent).toBeNull();
    // the FK rejects a parent that does not exist
    await expect(
      insertRun(db, { workspaceId: ws.id, agentId: null, prId: pr.id, parentId: '00000000-0000-0000-0000-000000000000' }),
    ).rejects.toThrow();
  });

  it('deleting one child keeps the parent and its sibling (AC-13)', async () => {
    const { db, parent, c1, c2 } = await scenario();
    await db.delete(t.agentRuns).where(eq(t.agentRuns.id, c1.id));
    const parents = await db.select().from(t.multiAgentRuns).where(eq(t.multiAgentRuns.id, parent.id));
    expect(parents).toHaveLength(1);
    expect(await link(c1.id)).toBeUndefined();
    expect((await link(c2.id))!.parent).toBe(parent.id);
  });

  it('deleting the parent keeps the children and nulls their link (AC-14)', async () => {
    const { db, parent, c1, c2 } = await scenario();
    await db.delete(t.multiAgentRuns).where(eq(t.multiAgentRuns.id, parent.id));
    expect(await link(c1.id)).toEqual({ id: c1.id, parent: null });
    expect(await link(c2.id)).toEqual({ id: c2.id, parent: null });
  });

  it('deleting the PR cascades the parent and keeps the child runs with a null link', async () => {
    const { db, pr, parent, c1 } = await scenario();
    await db.delete(t.pullRequests).where(eq(t.pullRequests.id, pr.id));
    expect(await db.select().from(t.multiAgentRuns).where(eq(t.multiAgentRuns.id, parent.id))).toHaveLength(0);
    expect(await link(c1.id)).toEqual({ id: c1.id, parent: null });
  });

  it('indexes the child link and the workspace/ran_at list', async () => {
    const rows = await pg.handle.db.execute<{ indexname: string }>(
      sql`select indexname from pg_indexes where tablename in ('agent_runs', 'multi_agent_runs')`,
    );
    const names = [...rows].map((r) => r.indexname);
    expect(names).toContain('agent_runs_multi_agent_idx');
    expect(names).toContain('multi_agent_runs_ws_ran_idx');
  });
});
