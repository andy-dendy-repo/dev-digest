import { and, asc, desc, eq, inArray, isNotNull, sql } from 'drizzle-orm';
import type { DbOrTx } from '../../../db/client.js';
import * as t from '../../../db/schema.js';
import type {
  AgentEstimateRow,
  ChildRun,
  ChildRunStats,
  MultiAgentParent,
} from '../domain.js';
import { toFindingRecord } from './mappers.js';
import * as reviewRepo from './review.repo.js';

/** How many finished runs per agent the estimates average over. */
const ESTIMATE_WINDOW = 20;

/** Create the parent of a multi-agent request; returns its id. */
export async function createMultiAgentRun(
  db: DbOrTx,
  workspaceId: string,
  prId: string,
): Promise<string> {
  const [row] = await db
    .insert(t.multiAgentRuns)
    .values({ workspaceId, prId })
    .returning({ id: t.multiAgentRuns.id });
  return row!.id;
}

function parentSelect() {
  return {
    id: t.multiAgentRuns.id,
    prId: t.multiAgentRuns.prId,
    ranAt: t.multiAgentRuns.ranAt,
    prNumber: t.pullRequests.number,
    prTitle: t.pullRequests.title,
    repoId: t.pullRequests.repoId,
  };
}

/** Newest parents of the workspace with their children's figures. */
export async function recentMultiAgentRuns(
  db: DbOrTx,
  workspaceId: string,
  limit: number,
): Promise<{ parent: MultiAgentParent; children: ChildRunStats[] }[]> {
  const parents = await db
    .select(parentSelect())
    .from(t.multiAgentRuns)
    .innerJoin(t.pullRequests, eq(t.pullRequests.id, t.multiAgentRuns.prId))
    .where(eq(t.multiAgentRuns.workspaceId, workspaceId))
    .orderBy(desc(t.multiAgentRuns.ranAt))
    .limit(limit);
  if (parents.length === 0) return [];
  const children = await db
    .select({
      parentId: t.agentRuns.multiAgentRunId,
      status: t.agentRuns.status,
      durationMs: t.agentRuns.durationMs,
      costUsd: t.agentRuns.costUsd,
    })
    .from(t.agentRuns)
    .where(inArray(t.agentRuns.multiAgentRunId, parents.map((p) => p.id)));
  return parents.map((parent) => ({
    parent,
    children: children
      .filter((c) => c.parentId === parent.id)
      .map(({ status, durationMs, costUsd }) => ({ status, durationMs, costUsd })),
  }));
}

/** One parent with its children (agent name, run figures, the review's findings). */
export async function getMultiAgentRun(
  db: DbOrTx,
  workspaceId: string,
  id: string,
): Promise<{ parent: MultiAgentParent; children: ChildRun[] } | undefined> {
  const [parent] = await db
    .select(parentSelect())
    .from(t.multiAgentRuns)
    .innerJoin(t.pullRequests, eq(t.pullRequests.id, t.multiAgentRuns.prId))
    .where(and(eq(t.multiAgentRuns.id, id), eq(t.multiAgentRuns.workspaceId, workspaceId)));
  if (!parent) return undefined;

  const runs = await db
    .select({ run: t.agentRuns, agentName: t.agents.name })
    .from(t.agentRuns)
    .leftJoin(t.agents, eq(t.agents.id, t.agentRuns.agentId))
    .where(eq(t.agentRuns.multiAgentRunId, id))
    .orderBy(asc(t.agentRuns.ranAt));

  const children: ChildRun[] = [];
  for (const { run, agentName } of runs) {
    const found = await reviewRepo.reviewForRun(db, run.id);
    children.push({
      runId: run.id,
      agentId: run.agentId,
      agentName: agentName ?? null,
      provider: run.provider,
      model: run.model,
      status: run.status,
      error: run.error,
      durationMs: run.durationMs,
      costUsd: run.costUsd,
      verdict: found?.review.verdict ?? null,
      score: run.score ?? found?.review.score ?? null,
      summary: found?.review.summary ?? null,
      findings: found ? found.findings.map(toFindingRecord) : [],
    });
  }
  return { parent, children };
}

/**
 * Per-agent count and averages over each agent's last 20 `done` runs (any PR).
 * Agents with no finished run still appear (count 0, null averages); `avg`
 * skips NULL durations and costs.
 */
export async function runEstimates(db: DbOrTx, workspaceId: string): Promise<AgentEstimateRow[]> {
  const ranked = db
    .select({
      agentId: t.agentRuns.agentId,
      durationMs: t.agentRuns.durationMs,
      costUsd: t.agentRuns.costUsd,
      rn: sql<number>`row_number() over (partition by ${t.agentRuns.agentId} order by ${t.agentRuns.ranAt} desc)`.as(
        'rn',
      ),
    })
    .from(t.agentRuns)
    .where(
      and(
        eq(t.agentRuns.workspaceId, workspaceId),
        eq(t.agentRuns.status, 'done'),
        isNotNull(t.agentRuns.agentId),
      ),
    )
    .as('ranked');
  const rows = await db
    .select({
      agentId: t.agents.id,
      runs: sql<number>`count(${ranked.agentId})`.mapWith(Number),
      avgDurationMs: sql<number | null>`avg(${ranked.durationMs})`.mapWith((v) =>
        v == null ? null : Math.round(Number(v)),
      ),
      avgCostUsd: sql<number | null>`avg(${ranked.costUsd})`.mapWith((v) => (v == null ? null : Number(v))),
    })
    .from(t.agents)
    .leftJoin(ranked, and(eq(ranked.agentId, t.agents.id), sql`${ranked.rn} <= ${ESTIMATE_WINDOW}`))
    .where(eq(t.agents.workspaceId, workspaceId))
    .groupBy(t.agents.id);
  return rows;
}
