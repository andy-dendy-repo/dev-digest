import type { FindingRecord } from '@devdigest/shared';

/**
 * Domain types of the reviews module: the shapes its use cases work with.
 * Persisted reviews/findings/runs use the shared contracts (`ReviewRecord`,
 * `FindingRecord`, `RunSummary`, `RunTrace`); the types below are the
 * module-internal views of a PR and its repo. `ReviewRepository` maps Drizzle
 * rows to them, so no core file sees a row type.
 */

/** A pull request as a review run needs it (workspace-scoped lookup). */
export interface ReviewPull {
  id: string;
  repoId: string;
  number: number;
  /** Author-controlled: fenced as untrusted in the prompt (`taskLine`). */
  title: string;
  /** Author-controlled: fenced as untrusted in the prompt (`taskLine`). */
  author: string;
  base: string;
  headSha: string;
  /** PR description; untrusted, wrapped + truncated by the engine. */
  body: string | null;
}

/** The repo a PR belongs to (git coordinates). */
export interface ReviewRepoRef {
  id: string;
  owner: string;
  name: string;
}

/** One persisted changed file of a PR (`pr_files`); `patch` is null for binaries/huge files. */
export interface PrFilePatch {
  path: string;
  patch: string | null;
}

/** Values for a new `agent_runs` row (created in `running` state). */
export interface NewAgentRun {
  workspaceId: string;
  agentId: string | null;
  prId: string;
  provider: string | null;
  model: string | null;
  /** Parent of a 2+ agent request; absent/null for a single-agent run. */
  multiAgentRunId?: string | null;
}

// ---- Multi-agent runs --------------------------------------------------------

/** A multi-agent run (the parent) with the PR it reviewed. */
export interface MultiAgentParent {
  id: string;
  prId: string;
  prNumber: number;
  prTitle: string;
  repoId: string;
  ranAt: Date;
}

/** The figures of a child run the list needs to derive totals. */
export interface ChildRunStats {
  /** Raw `agent_runs.status`: free text, null while unknown. */
  status: string | null;
  durationMs: number | null;
  costUsd: number | null;
}

/** One child run of a multi-agent run with the review it produced. */
export interface ChildRun extends ChildRunStats {
  runId: string;
  agentId: string | null;
  agentName: string | null;
  provider: string | null;
  model: string | null;
  error: string | null;
  verdict: string | null;
  score: number | null;
  summary: string | null;
  findings: FindingRecord[];
}

/** A finding with the run, PR and workspace it belongs to (Learn / eval-case input). */
export interface FindingSource {
  finding: FindingRecord;
  /** Null when the review has no run (legacy rows). */
  runId: string | null;
  agentId: string | null;
  prId: string;
  prNumber: number;
  repoId: string;
  workspaceId: string;
}

/** One agent's figures over its last finished runs. */
export interface AgentEstimateRow {
  agentId: string;
  runs: number;
  avgDurationMs: number | null;
  avgCostUsd: number | null;
}

/** A stored learning (`memory` row) or eval case, as the dedupe lookup returns it. */
export interface StoredCapture {
  id: string;
}

/** Values for a new `learning` memory row. */
export interface NewLearning {
  workspaceId: string;
  repoId: string;
  content: string;
  sources: unknown;
}

/** Values for a new agent eval case. */
export interface NewEvalCase {
  workspaceId: string;
  agentId: string;
  name: string;
  inputDiff: string;
  inputMeta: unknown;
  expectedOutput: unknown;
}
