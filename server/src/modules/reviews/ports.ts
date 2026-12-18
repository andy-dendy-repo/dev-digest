import type {
  ActiveRun,
  Agent,
  Finding,
  FindingRecord,
  GitClient,
  LLMProvider,
  Provider,
  ReviewRecord,
  RunSummary,
  RunTrace,
  UnifiedDiff,
} from '@devdigest/shared';
import type { RunBus } from '../../platform/sse.js';
import type { AgentsPort } from '../agents/ports.js';
import type { SkillsPort } from '../skills/ports.js';
import type { RepoIntel } from '../repo-intel/types.js';
import type { IntentPort } from '../intent/ports.js';
import type { ResolvedProjectContext } from '../project-context/ports.js';
import type {
  AgentEstimateRow,
  ChildRun,
  ChildRunStats,
  FindingSource,
  MultiAgentParent,
  NewAgentRun,
  NewEvalCase,
  NewLearning,
  PrFilePatch,
  ReviewPull,
  ReviewRepoRef,
  StoredCapture,
} from './domain.js';

/**
 * Ports of the reviews module (Application ring). Signatures use domain types
 * only; `ReviewRepository` implements them and maps Drizzle rows inside.
 */

/** Values for a new `reviews` row. */
export interface NewReview {
  workspaceId: string;
  prId: string;
  agentId: string | null;
  runId: string | null;
  kind: 'summary' | 'review';
  verdict: string | null;
  summary: string | null;
  score: number | null;
  model: string | null;
}

/** Terminal state of an agent run (`agent_runs` row). */
export interface RunCompletion {
  status: 'done' | 'failed' | 'cancelled';
  durationMs: number;
  tokensIn: number;
  tokensOut: number;
  /** USD cost; null when unknown (failed/cancelled runs, unpriced model). */
  costUsd?: number | null;
  findingsCount: number;
  grounding: string;
  /** Review score (0-100); null on failed/cancelled runs. */
  score?: number | null;
  /** Findings that tripped the agent's gate; 0 on failed/cancelled runs. */
  blockers?: number | null;
  /** Failure reason (status='failed') / cancellation note. Null clears it. */
  error?: string | null;
}

/** Identity of a persisted row (what the run executor needs back). */
export interface Persisted {
  id: string;
}

/** The writes that record a finished review run. */
export interface ReviewWritePort {
  insertReview(values: NewReview): Promise<Persisted>;
  insertFindings(reviewId: string, findings: Finding[]): Promise<Persisted[]>;
  /** Record the head SHA a review ran against (PR-list freshness). */
  markReviewed(prId: string, sha: string): Promise<void>;
  completeAgentRun(runId: string, values: RunCompletion): Promise<void>;
  saveRunTrace(runId: string, trace: RunTrace): Promise<void>;
}

/**
 * Atomic review persistence: review → findings → PR reviewed-sha → run
 * completion → trace commit together or not at all, so a failure part-way
 * never leaves findings for a run that is marked failed (or a `done` run with
 * no trace). A failed write rejects with a `PersistenceError` (short, safe
 * message; the driver error on `cause`).
 */
export interface ReviewsUnitOfWork {
  run<T>(work: (repos: { reviews: ReviewWritePort }) => Promise<T>): Promise<T>;
}

/**
 * Atomic run start: the multi-agent parent row and every child `agent_runs`
 * row commit together or not at all, so a failed child insert never leaves an
 * orphan parent.
 */
export interface RunStartUnitOfWork {
  run<T>(
    work: (repos: {
      runs: Pick<RunsPort, 'createAgentRun'>;
      multiAgentRuns: Pick<MultiAgentRunsPort, 'createMultiAgentRun'>;
    }) => Promise<T>,
  ): Promise<T>;
}

/** The PR side a review needs: workspace-scoped PR lookup, its repo, its stored patches. */
export interface PullLookupPort {
  getPull(workspaceId: string, prId: string): Promise<ReviewPull | undefined>;
  getRepo(repoId: string): Promise<ReviewRepoRef | undefined>;
  getPrFiles(prId: string): Promise<PrFilePatch[]>;
}

/** Persisted reviews and finding actions. */
export interface ReviewsPort {
  /** Reviews of a PR, newest first, each with its findings (`agent_name` left null). */
  reviewsForPull(prId: string): Promise<ReviewRecord[]>;
  /**
   * The single review one run produced, with its findings (`agent_name` left
   * null); undefined when the run produced none (failed or cancelled).
   * Callers that want one run's findings must not read `reviewsForPull` and
   * filter: that returns every agent's every historical review for the PR.
   */
  reviewForRun(runId: string): Promise<ReviewRecord | undefined>;
  /** Delete a review (+ findings, cascade) in the workspace; false when not found there. */
  deleteReview(workspaceId: string, reviewId: string): Promise<boolean>;
  /** Workspace that owns a finding (via review → PR); undefined when it does not exist. */
  findingWorkspace(findingId: string): Promise<string | undefined>;
  setFindingAccepted(findingId: string, at: Date | null): Promise<FindingRecord | undefined>;
  setFindingDismissed(findingId: string, at: Date | null): Promise<FindingRecord | undefined>;
}

/** Agent runs (`agent_runs`) and their single-document traces (`run_traces`). */
export interface RunsPort {
  /** Create a run in `running` state; returns its id (= the runId). */
  createAgentRun(values: NewAgentRun): Promise<string>;
  /** Whether a run exists in the workspace (ownership check for `/runs/:id/*`). */
  isRunInWorkspace(workspaceId: string, runId: string): Promise<boolean>;
  completeAgentRun(runId: string, values: RunCompletion): Promise<void>;
  /** Persist the WHOLE run log as ONE document (upsert by runId). */
  saveRunTrace(runId: string, trace: RunTrace): Promise<void>;
  getRunTrace(runId: string): Promise<RunTrace | undefined>;
  /** In-flight runs of a PR, joined with the agent name. */
  activeRunsForPull(workspaceId: string, prId: string): Promise<ActiveRun[]>;
  /** All runs of a PR (any status), newest first. */
  listRunsForPull(workspaceId: string, prId: string): Promise<RunSummary[]>;
  /** Delete a run (+ trace, + the review it produced) in the workspace. */
  deleteAgentRun(workspaceId: string, runId: string): Promise<boolean>;
  /** Mark a still-running run cancelled (no-op if it already finished). */
  cancelRunIfRunning(runId: string): Promise<boolean>;
  /** Boot-time: mark every run left `running` by a dead process as failed. */
  reapStaleRunningRuns(): Promise<number>;
}

/** Multi-agent runs: the parent of a 2+ agent request, and its read side. */
export interface MultiAgentRunsPort {
  /** Create the parent for a PR; returns its id. */
  createMultiAgentRun(workspaceId: string, prId: string): Promise<string>;
  /** Newest parents of the workspace with their children's figures. */
  recentMultiAgentRuns(
    workspaceId: string,
    limit: number,
  ): Promise<{ parent: MultiAgentParent; children: ChildRunStats[] }[]>;
  /** One parent with its children and their findings; undefined outside the workspace. */
  getMultiAgentRun(
    workspaceId: string,
    id: string,
  ): Promise<{ parent: MultiAgentParent; children: ChildRun[] } | undefined>;
  /** Per-agent averages over the last 20 finished runs of every agent in the workspace. */
  runEstimates(workspaceId: string): Promise<AgentEstimateRow[]>;
}

/** Learn-from-finding and finding-to-eval-case storage. */
export interface FindingCapturePort {
  /** The finding with its run/PR/workspace; undefined when any link is missing. */
  findingSource(findingId: string): Promise<FindingSource | undefined>;
  findLearning(workspaceId: string, findingId: string): Promise<StoredCapture | undefined>;
  insertLearning(values: NewLearning): Promise<StoredCapture>;
  findEvalCase(workspaceId: string, findingId: string): Promise<StoredCapture | undefined>;
  insertEvalCase(values: NewEvalCase): Promise<StoredCapture>;
}

/** The skills a run injects: linked, enabled for the agent and globally, in order. */
export type SkillsReadPort = Pick<SkillsPort, 'effectiveForAgent'>;

/** The agent reads a review needs. */
export type AgentsReadPort = Pick<AgentsPort, 'listEnabled' | 'getById'>;

/** The repo-intel enrichments the prompt uses (all best-effort, degrade to empty). */
export type RepoIntelReadPort = Pick<RepoIntel, 'getCallerSignatures' | 'getRepoMap' | 'getFileRank'>;

/** Minimal structured logger (pino-compatible: (obj, msg)) for runtime logs. */
export type Logger = {
  info: (obj: unknown, msg?: string) => void;
  warn: (obj: unknown, msg?: string) => void;
  error: (obj: unknown, msg?: string) => void;
  debug: (obj: unknown, msg?: string) => void;
};

/** A progress line from the diff source (where the diff came from, what failed). */
export type DiffNote = (msg: string) => void;

/** Where a review gets the PR's unified diff from. */
export interface DiffSource {
  load(pull: ReviewPull, repo: ReviewRepoRef, note?: DiffNote): Promise<UnifiedDiff>;
}

/** A queued run: the agent to execute and its pre-created run id. */
export interface RunJob {
  agent: Agent;
  runId: string;
}

/** Background execution of queued runs (not awaited by the route). */
export interface RunExecutor {
  executeRuns(
    workspaceId: string,
    pull: ReviewPull,
    repo: ReviewRepoRef,
    jobs: RunJob[],
    logger?: Logger,
  ): Promise<void>;
}

export interface DiffLoaderDeps {
  /** Lazy: the git adapter is built on first use. */
  git: () => GitClient;
  pulls: Pick<PullLookupPort, 'getPrFiles'>;
}

/** What the executor needs from project context: the documents one agent run injects. */
export interface ProjectContextReadPort {
  forRun(workspaceId: string, repoId: string, agentId: string): Promise<ResolvedProjectContext>;
}

export interface ReviewRunExecutorDeps {
  /** Failure/cancel writes (outside the unit of work). */
  runs: Pick<RunsPort, 'completeAgentRun' | 'saveRunTrace'>;
  uow: ReviewsUnitOfWork;
  diffs: DiffSource;
  /** Throws (ConfigError) when the provider's key is not configured. */
  llm: (id: Provider) => Promise<LLMProvider>;
  /** Lazy: the facade is built on first use. */
  repoIntel: () => RepoIntelReadPort;
  runBus: RunBus;
  skills: SkillsReadPort;
  /** The PR's derived intent (M3); the executor only ever asks for the review's intent. */
  intent: Pick<IntentPort, 'forReview'>;
  /** The agent's project-context documents, resolved once per agent run (SPEC-01). */
  projectContext: ProjectContextReadPort;
  /** Token counter (cl100k) for the trace's per-section / per-skill tokens. */
  countTokens: (text: string) => number;
}

export interface ReviewServiceDeps {
  reviews: ReviewsPort;
  runs: RunsPort;
  pulls: PullLookupPort;
  agents: AgentsReadPort;
  runBus: RunBus;
  executor: RunExecutor;
  multiAgentRuns: Pick<MultiAgentRunsPort, 'createMultiAgentRun'>;
  /** When set, the parent + child run rows are created in one transaction; otherwise via the plain ports. */
  startUow?: RunStartUnitOfWork;
}
