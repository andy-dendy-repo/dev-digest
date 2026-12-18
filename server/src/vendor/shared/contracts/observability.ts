import { z } from 'zod';
import { Severity, Verdict } from './findings.js';
import { FindingRecord } from './review-api.js';

/**
 * A5 — Observability / Multi-agent contracts (L07).
 *
 * This file owns:
 *   - MultiAgentRunSummary / MultiAgentRun  GET /multi-agent-runs[/:id]
 *   - AgentColumn / FindingGroup            one agent's column, and the findings
 *                                           several agents flagged at one place
 *   - AgentEstimate                         GET /run-estimates
 *   - LearnFindingResponse / EvalCaseFromFindingResponse   POST /findings/:id/(learn|eval-case)
 *   - AgentStats                            per-agent quality aggregates (GET /agents/:id/stats)
 *   - CuratorResult                         the cross-session memory curator outcome
 *
 * The single-document run trace itself stays in `contracts/trace.ts` (RunTrace).
 */

// ---------------------------------------------------------------------------
// Multi-Agent Review
// ---------------------------------------------------------------------------

export const AgentRunStatus = z.enum(['running', 'done', 'failed', 'cancelled']);
export type AgentRunStatus = z.infer<typeof AgentRunStatus>;

/** `running` while any child run is running, else `done` (failures are counted separately). */
export const MultiAgentRunStatus = z.enum(['running', 'done']);
export type MultiAgentRunStatus = z.infer<typeof MultiAgentRunStatus>;

/** One row of the recent-runs list. Totals are derived at read time. */
export const MultiAgentRunSummary = z.object({
  id: z.string(),
  pr_id: z.string(),
  pr_number: z.number().int(),
  pr_title: z.string(),
  repo_id: z.string(),
  ran_at: z.string(),
  agent_count: z.number().int(),
  failed_count: z.number().int(),
  status: MultiAgentRunStatus,
  total_duration_ms: z.number().int().nullable(),
  total_cost_usd: z.number().nullable(),
});
export type MultiAgentRunSummary = z.infer<typeof MultiAgentRunSummary>;

/** One agent's result column. `agent_*` are null when the agent was deleted. */
export const AgentColumn = z.object({
  run_id: z.string(),
  agent_id: z.string().nullable(),
  agent_name: z.string().nullable(),
  provider: z.string().nullable(),
  model: z.string().nullable(),
  status: AgentRunStatus,
  error: z.string().nullable(),
  verdict: Verdict.nullable(),
  score: z.number().int().nullable(),
  summary: z.string().nullable(),
  duration_ms: z.number().int().nullable(),
  cost_usd: z.number().nullable(),
  findings: z.array(FindingRecord),
});
export type AgentColumn = z.infer<typeof AgentColumn>;

export const FindingGroupMember = z.object({
  finding_id: z.string(),
  run_id: z.string(),
  agent_id: z.string().nullable(),
});
export type FindingGroupMember = z.infer<typeof FindingGroupMember>;

/** One agent's stance on a group: a severity, or why it has none. */
export const GroupTake = z.object({
  run_id: z.string(),
  agent_name: z.string().nullable(),
  take: z.union([Severity, z.literal('did_not_flag'), z.literal('no_result')]),
  note: z.string().nullable(),
});
export type GroupTake = z.infer<typeof GroupTake>;

/** Findings several agents raised at the same place; `conflict` when they disagree. */
export const FindingGroup = z.object({
  id: z.string(),
  file: z.string(),
  line: z.number().int(),
  title: z.string(),
  conflict: z.boolean(),
  members: z.array(FindingGroupMember),
  takes: z.array(GroupTake),
});
export type FindingGroup = z.infer<typeof FindingGroup>;

/** Response of GET /multi-agent-runs/:id. */
export const MultiAgentRun = MultiAgentRunSummary.extend({
  columns: z.array(AgentColumn),
  groups: z.array(FindingGroup),
});
export type MultiAgentRun = z.infer<typeof MultiAgentRun>;

/** One agent's typical cost and duration over its last finished runs (GET /run-estimates). */
export const AgentEstimate = z.object({
  agent_id: z.string(),
  runs: z.number().int(),
  avg_duration_ms: z.number().int().nullable(),
  avg_cost_usd: z.number().nullable(),
});
export type AgentEstimate = z.infer<typeof AgentEstimate>;

/** Response of POST /findings/:id/learn. */
export const LearnFindingResponse = z.object({
  memory_id: z.string(),
  created: z.boolean(),
});
export type LearnFindingResponse = z.infer<typeof LearnFindingResponse>;

/** Response of POST /findings/:id/eval-case. */
export const EvalCaseFromFindingResponse = z.object({
  eval_case_id: z.string(),
  created: z.boolean(),
});
export type EvalCaseFromFindingResponse = z.infer<typeof EvalCaseFromFindingResponse>;

// ---------------------------------------------------------------------------
// Per-agent Stats (GET /agents/:id/stats)
// ---------------------------------------------------------------------------

/** A single (date, value) point for a sparkline/trend. */
export const StatPoint = z.object({ label: z.string(), value: z.number() });
export type StatPoint = z.infer<typeof StatPoint>;

export const AgentStats = z.object({
  agent_id: z.string(),
  agent_name: z.string(),
  runs: z.number().int(),
  findings_total: z.number().int(),
  /** accept-rate is the headline quality signal. 0..1 over acted findings. */
  accepted: z.number().int(),
  dismissed: z.number().int(),
  pending: z.number().int(),
  accept_rate: z.number().nullable(),
  dismiss_rate: z.number().nullable(),
  avg_findings_per_run: z.number().nullable(),
  total_cost_usd: z.number().nullable(),
  avg_cost_usd: z.number().nullable(),
  avg_latency_ms: z.number().nullable(),
  findings_by_severity: z.object({
    CRITICAL: z.number().int(),
    WARNING: z.number().int(),
    SUGGESTION: z.number().int(),
  }),
  /** recent runs for a small trend chart (oldest→newest). */
  trend: z.array(StatPoint),
});
export type AgentStats = z.infer<typeof AgentStats>;

// ---------------------------------------------------------------------------
// Cross-session memory curator
// ---------------------------------------------------------------------------

/** A merge the curator performed (or would perform in dry-run). */
export const CuratorMerge = z.object({
  kept_id: z.string(),
  merged_ids: z.array(z.string()),
  content: z.string(),
  similarity: z.number(),
});
export type CuratorMerge = z.infer<typeof CuratorMerge>;

export const CuratorResult = z.object({
  scanned: z.number().int(),
  merges: z.array(CuratorMerge),
  removed: z.number().int(),
  dry_run: z.boolean(),
});
export type CuratorResult = z.infer<typeof CuratorResult>;
