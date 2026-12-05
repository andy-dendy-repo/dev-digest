import type { GitHubClient, PrDetail } from '@devdigest/shared';
import type { PullsPort } from '../pulls/ports.js';
import type { RepoIntel } from '../repo-intel/types.js';

/** The slice of the pulls store blast reads (workspace-scoped lookup + stored files). */
export type BlastPullsPort = Pick<PullsPort, 'findPull' | 'storedDetail'>;

/**
 * Ensures the PR detail (and its `pr_files` rows) exist: fetches from GitHub when
 * possible, falls back to stored rows offline. Wired to `PullsService.getDetail`.
 */
export type PullDetailLoader = (workspaceId: string, prId: string) => Promise<Pick<PrDetail, 'files'>>;

/** The repo-intel facade methods blast needs. */
export type BlastRepoIntelPort = Pick<RepoIntel, 'getBlastRadius' | 'getIndexState'>;

/** Structured logger (pino-compatible subset). */
export interface BlastLogger {
  info(obj: unknown, msg?: string): void;
  warn(obj: unknown, msg?: string): void;
}

export interface BlastServiceDeps {
  pulls: BlastPullsPort;
  loadDetail: PullDetailLoader;
  /** Lazy so the facade is only built when a request needs it. */
  repoIntel: () => BlastRepoIntelPort;
  log: BlastLogger;
  /** The repo-intel feature flag (the facade reports `no_data` when it is off). */
  intelEnabled: boolean;
}

/** The GitHub method the prior-PRs lookup needs. */
export type HistoryGitHub = Pick<GitHubClient, 'listMergedPullsTouching'>;

export interface HistoryServiceDeps {
  pulls: BlastPullsPort;
  loadDetail: PullDetailLoader;
  /** Throws (ConfigError) when no GitHub token is configured. */
  github: () => Promise<HistoryGitHub>;
  log: BlastLogger;
}
