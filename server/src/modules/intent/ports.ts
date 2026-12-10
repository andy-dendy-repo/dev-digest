/**
 * intent ports — what reference resolution needs from the outside world, as the
 * narrow slices of the shared adapter ports it actually calls.
 *
 *   github     → `OctokitGitHubClient` (`adapters/github`)
 *   git        → `SimpleGitClient`     (`adapters/git`)
 *   docFetcher → `NodeDocFetcher`      (`adapters/doc-fetcher`, SSRF-safe)
 */
import type {
  DocFetcher,
  GitClient,
  GitHubClient,
  Intent,
  IntentFailureReason,
  LLMProvider,
  LinkedRef,
  PrIntentRecord,
  PrIntentResponse,
  Provider,
  RepoRef,
} from '@devdigest/shared';
import type { ReviewIntent } from '@devdigest/reviewer-core';
import type { SettingsReader } from '../settings/ports.js';

export interface ResolverDeps {
  github: Pick<GitHubClient, 'getIssue' | 'getContent' | 'getGist'>;
  git: Pick<GitClient, 'fetchPullHead' | 'readFileAt'>;
  docFetcher: DocFetcher;
}

/** Minimal structured logger (pino-compatible: `(obj, msg)`). Structurally the reviews `Logger`. */
export type IntentLogger = {
  info: (obj: unknown, msg?: string) => void;
  warn: (obj: unknown, msg?: string) => void;
  error: (obj: unknown, msg?: string) => void;
  debug: (obj: unknown, msg?: string) => void;
};

/** What the store loads for one PR: the pull, its repo and its changed files. */
export interface IntentPullContext {
  id: string;
  number: number;
  title: string;
  body: string | null;
  headSha: string;
  linkedRefs: LinkedRef[];
  repo: RepoRef;
  files: { path: string; additions: number; deletions: number; patch: string | null }[];
}

export type StoredIntent =
  | { status: 'ready'; record: PrIntentRecord }
  | {
      status: 'failed';
      prId: string;
      headSha: string;
      error: string;
      provider: string | null;
      model: string | null;
      derivedAt: string;
    };

/** Persistence of derived intents (`intent/repository.ts`, Drizzle). One row per PR. */
export interface IntentStore {
  /** Workspace-scoped: `undefined` for an unknown or foreign PR. */
  getPullContext(workspaceId: string, prId: string): Promise<IntentPullContext | undefined>;
  get(prId: string): Promise<StoredIntent | undefined>;
  /** Upsert on `pr_id`. */
  saveReady(record: PrIntentRecord): Promise<void>;
  /** Upsert on `pr_id`; `error` holds an `IntentFailureReason` code. */
  saveFailed(row: { prId: string; headSha: string; provider: string; model: string; error: IntentFailureReason }): Promise<void>;
}

export interface IntentServiceDeps {
  store: IntentStore;
  /** The `review_intent` feature model is resolved from the workspace settings. */
  settings: SettingsReader;
  /** Throws (ConfigError) when the provider's key is not configured. */
  llm: (id: Provider) => Promise<LLMProvider>;
  resolvers: ResolverDeps;
  countTokens: (text: string) => number;
}

export type ForReviewResult =
  | { origin: 'stored' | 'stale' | 'derived'; intent: ReviewIntent; record: PrIntentRecord }
  | { origin: 'unavailable'; reason: IntentFailureReason };

/** Read-only view of the stored intent (no derivation is ever started). */
export interface IntentPeek {
  status: 'ready' | 'stale' | 'deriving' | 'failed' | 'none';
  /** Present for `ready` and `stale`. */
  intent?: Intent;
}

export interface IntentPort {
  /**
   * The stored intent without side effects: `deriving` while a derivation is in flight, `none`
   * when nothing is stored. Never calls a model and never starts a derivation.
   */
  peek(workspaceId: string, prId: string): Promise<IntentPeek>;
  /** Stored intent, or `deriving` (a background derivation was started when there was none). */
  get(workspaceId: string, prId: string, log?: IntentLogger): Promise<PrIntentResponse>;
  /** Joins an in-flight derivation or starts one; answers `deriving`. */
  rederive(workspaceId: string, prId: string, log?: IntentLogger): Promise<PrIntentResponse>;
  /** The intent a review should use; never rejects for classifier failures. */
  forReview(workspaceId: string, prId: string, log?: IntentLogger): Promise<ForReviewResult>;
}
