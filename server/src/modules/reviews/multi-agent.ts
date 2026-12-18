import type {
  AgentColumn,
  AgentEstimate,
  AgentRunStatus,
  MultiAgentRun,
  MultiAgentRunSummary,
} from '@devdigest/shared';
import { NotFoundError } from '../../platform/errors.js';
import type { ChildRun, ChildRunStats, MultiAgentParent } from './domain.js';
import { groupFindings } from './grouping.js';
import type { MultiAgentRunsPort } from './ports.js';

/**
 * Reads of multi-agent runs and per-agent run estimates. Totals and statuses
 * are derived from the children at read time; nothing here calls a model.
 */

const RECENT_LIMIT = 10;

/** A null or unknown stored status counts as a failed run. */
function runStatus(raw: string | null): AgentRunStatus {
  return raw === 'running' || raw === 'done' || raw === 'cancelled' ? raw : 'failed';
}

/** Column order: agent name A–Z, deleted agents (no name) last. */
function byAgentName(a: AgentColumn, b: AgentColumn): number {
  if (a.agent_name === b.agent_name) return 0;
  if (a.agent_name === null) return 1;
  if (b.agent_name === null) return -1;
  return a.agent_name.localeCompare(b.agent_name);
}

export function toColumn(child: ChildRun): AgentColumn {
  return {
    run_id: child.runId,
    agent_id: child.agentId,
    agent_name: child.agentName,
    provider: child.provider,
    model: child.model,
    status: runStatus(child.status),
    error: child.error,
    verdict: child.verdict as AgentColumn['verdict'],
    score: child.score,
    summary: child.summary,
    duration_ms: child.durationMs,
    cost_usd: child.costUsd,
    findings: child.findings,
  };
}

/**
 * `running` while any child runs, else `done`. Duration is the longest finished
 * child (the runs are parallel), cost the sum of the known costs; both null
 * when nothing is known.
 */
export function summarize(parent: MultiAgentParent, children: ChildRunStats[]): MultiAgentRunSummary {
  const statuses = children.map((c) => runStatus(c.status));
  const finished = children.filter((_, i) => statuses[i] !== 'running');
  const durations = finished.map((c) => c.durationMs).filter((d): d is number => d !== null);
  const costs = children.map((c) => c.costUsd).filter((c): c is number => c !== null);
  return {
    id: parent.id,
    pr_id: parent.prId,
    pr_number: parent.prNumber,
    pr_title: parent.prTitle,
    repo_id: parent.repoId,
    ran_at: parent.ranAt.toISOString(),
    agent_count: children.length,
    failed_count: statuses.filter((s) => s === 'failed').length,
    status: statuses.includes('running') ? 'running' : 'done',
    total_duration_ms: durations.length > 0 ? Math.max(...durations) : null,
    total_cost_usd: costs.length > 0 ? costs.reduce((a, b) => a + b, 0) : null,
  };
}

/** The 10 newest multi-agent runs of the workspace. */
export async function listMultiAgentRuns(
  ports: Pick<MultiAgentRunsPort, 'recentMultiAgentRuns'>,
  workspaceId: string,
): Promise<MultiAgentRunSummary[]> {
  const rows = await ports.recentMultiAgentRuns(workspaceId, RECENT_LIMIT);
  return rows.map(({ parent, children }) => summarize(parent, children));
}

/** One run with its agent columns (A–Z) and the finding groups across them. */
export async function getMultiAgentRun(
  ports: Pick<MultiAgentRunsPort, 'getMultiAgentRun'>,
  workspaceId: string,
  id: string,
): Promise<MultiAgentRun> {
  const found = await ports.getMultiAgentRun(workspaceId, id);
  if (!found) throw new NotFoundError('Multi-agent run not found');
  const columns = found.children.map(toColumn).sort(byAgentName);
  return { ...summarize(found.parent, found.children), columns, groups: groupFindings(columns) };
}

/** Each agent's typical duration and cost over its recent finished runs. */
export async function runEstimates(
  ports: Pick<MultiAgentRunsPort, 'runEstimates'>,
  workspaceId: string,
): Promise<AgentEstimate[]> {
  const rows = await ports.runEstimates(workspaceId);
  return rows.map((r) => ({
    agent_id: r.agentId,
    runs: r.runs,
    avg_duration_ms: r.avgDurationMs,
    avg_cost_usd: r.avgCostUsd,
  }));
}
