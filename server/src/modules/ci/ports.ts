import type {
  AgentCiOverview,
  CiInstallation,
  CiPostAs,
  CiRun,
  CiTarget,
  CiTrigger,
} from '@devdigest/shared';
import type { CiLearning, CiRunDraft } from './domain.js';

/** The built agent-runner bundle, read at export time. `null` when it was never built. */
export interface RunnerBundleSource {
  read(): Promise<string | null>;
}

/** Minimal logger the services need (structurally satisfied by pino / Fastify's logger). */
export interface CiLogger {
  warn(obj: unknown, msg?: string): void;
}

export interface UpsertInstallationInput {
  agentId: string;
  repo: string;
  repoGithubId: number;
  targetType: CiTarget;
  /** Kept as the stored value when the installation already exists. */
  agentSlug: string;
  postAs: CiPostAs;
  triggers: CiTrigger[];
  workflowVersion: number;
  prUrl: string | null;
}

/** An installation together with the owning agent's current name. */
export interface InstallationWithAgent {
  installation: CiInstallation;
  agentName: string;
}

export interface CiRunInsert extends CiRunDraft {
  workspaceId: string;
  ciInstallationId: string;
  agentId: string;
  prUrl: string | null;
}

/** The `agent_runs` row (source `ci`) written together with a CI run. Always terminal. */
export interface CiAgentRunInsert {
  workspaceId: string;
  agentId: string;
  prId: string | null;
  status: 'done' | 'failed';
  ranAt: string | null;
  durationMs: number | null;
  costUsd: number | null;
  findingsCount: number | null;
  error: string | null;
}

/** Persistence of installations and ingested CI runs. Workspace-facing reads are scoped by `workspaceId`. */
export interface CiStore {
  findInstallation(agentId: string, repoGithubId: number): Promise<CiInstallation | null>;
  /** The agent (other than `agentId`) installed in this repository, if any. */
  installationOfOtherAgent(
    workspaceId: string,
    repoGithubId: number,
    agentId: string,
  ): Promise<{ agentName: string } | null>;
  /** Insert, or update by (agent, repository); never overwrites the stored `agent_slug`. */
  upsertInstallation(input: UpsertInstallationInput): Promise<CiInstallation>;
  listInstallations(workspaceId: string, agentId?: string): Promise<InstallationWithAgent[]>;
  overview(workspaceId: string, agentId: string): Promise<AgentCiOverview>;
  /** Newest first, with the agent name. */
  listRuns(workspaceId: string, limit: number): Promise<CiRun[]>;
  /** Which of these GitHub run ids are already recorded. */
  knownRunIds(ids: number[]): Promise<Set<number>>;
  /** One transaction: the CI run (idempotent on `github_run_id`) + its agent run. */
  recordRun(run: CiRunInsert, agentRun: CiAgentRunInsert): Promise<'inserted' | 'known'>;
  setLastIngested(installationId: string, at: Date): Promise<void>;
  /** Memory entries of kind `learning` scoped to the repository, oldest first. */
  repoLearnings(workspaceId: string, repoId: string): Promise<CiLearning[]>;
}
