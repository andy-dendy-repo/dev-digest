import { z } from 'zod';
import type {
  PrMeta,
  PrDetail,
  IssueMeta,
  LinkedRef,
  PrReviewComment,
} from './contracts/platform.js';

/**
 * Adapter interfaces. ALL external calls go behind these interfaces.
 * Real implementations live in `apps/api/src/adapters/*`; mock implementations
 * live alongside for tests/dev (Services depend on the interface, not the impl).
 */

// ---------- LLM ----------
export const ModelInfo = z.object({
  id: z.string(),
  provider: z.enum(['openai', 'anthropic', 'openrouter']),
  label: z.string().nullish(),
  created: z.number().int().nullish(),
  /** Pricing in USD per 1M tokens (when the provider exposes it, e.g. OpenRouter). */
  pricing: z
    .object({ promptPerM: z.number(), completionPerM: z.number() })
    .nullish(),
  /** Max context window in tokens (when the provider exposes it). */
  contextLength: z.number().int().nullish(),
});
export type ModelInfo = z.infer<typeof ModelInfo>;

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface CompletionRequest {
  model: string;
  messages: ChatMessage[];
  temperature?: number;
  maxTokens?: number;
  timeoutMs?: number;
}

export interface CompletionResult {
  text: string;
  model: string;
  tokensIn: number;
  tokensOut: number;
  costUsd: number | null;
}

/**
 * Structured-output request. `schema` is a Zod schema; `schemaName` names the
 * tool / json_schema. `maxRetries` controls reprompt-on-error.
 */
export interface StructuredRequest<T> {
  model: string;
  schema: z.ZodType<T>;
  schemaName: string;
  messages: ChatMessage[];
  temperature?: number;
  maxTokens?: number;
  timeoutMs?: number;
  maxRetries?: number;
  /**
   * OpenRouter session id — groups related generations (e.g. all map-reduce
   * chunks of one review) into a session in the OpenRouter dashboard. Sent as
   * the `session_id` body field; ignored by providers that don't support it.
   */
  sessionId?: string;
}

export interface StructuredResult<T> {
  data: T;
  model: string;
  tokensIn: number;
  tokensOut: number;
  costUsd: number | null;
  raw: string;
  attempts: number;
}

export interface LLMProvider {
  readonly id: 'openai' | 'anthropic' | 'openrouter';
  listModels(): Promise<ModelInfo[]>;
  complete(req: CompletionRequest): Promise<CompletionResult>;
  completeStructured<T>(req: StructuredRequest<T>): Promise<StructuredResult<T>>;
  embed(texts: string[]): Promise<number[][]>;
}

// ---------- Embedder ----------
export interface Embedder {
  /** OpenAI text-embedding-3-small → 1536 dims. */
  embed(texts: string[]): Promise<number[][]>;
  readonly dims: number;
}

// ---------- GitHub (Octokit REST, thin) ----------
export interface RepoRef {
  owner: string;
  name: string;
}

/** Repository facts the CI export needs (numeric id is stable across renames). */
export interface RepositoryInfo {
  id: number;
  fullName: string;
  defaultBranch: string;
}

/** `unknown` = GitHub did not answer definitively (e.g. the token lacks the scope). */
export type ActionsSecretStatus = 'set' | 'not_set' | 'unknown';

export interface WorkflowRunSummary {
  id: number;
  headSha: string;
  conclusion: string | null;
  htmlUrl: string;
  /** Numbers of the pull requests GitHub associates with the run (may be empty). */
  prNumbers: number[];
  repositoryFullName: string;
  startedAt: string | null;
}

export interface ListWorkflowRunsOptions {
  event: 'pull_request';
  status: 'completed';
  perPage: number;
}

export interface RunArtifactSummary {
  id: number;
  name: string;
  sizeInBytes: number;
  expired: boolean;
}

export interface GitHubReviewPayload {
  body: string;
  event: 'APPROVE' | 'REQUEST_CHANGES' | 'COMMENT';
  comments?: { path: string; line: number; body: string }[];
}

/** Create one standalone inline review comment (or a reply to a thread). */
export interface CreateReviewCommentInput {
  /** Head commit the comment pins to (GitHub requires commit_id). */
  commitId: string;
  path: string;
  line: number;
  side?: 'LEFT' | 'RIGHT';
  body: string;
  /** When set, post as a reply to that comment's thread instead of a new one. */
  inReplyTo?: number;
}

export interface OpenPrPayload {
  title: string;
  head: string;
  base: string;
  body: string;
}

/** A single file to write in a commit (path relative to repo root + UTF-8 text). */
export interface CommitFile {
  path: string;
  contents: string;
}

export interface CommitFilesPayload {
  /** Branch to create-or-update with the commit (e.g. "devdigest/ci"). */
  branch: string;
  /** Base branch to fork from when `branch` does not yet exist (e.g. "main"). */
  base: string;
  message: string;
  files: CommitFile[];
}

export interface GistFile {
  filename: string;
  content: string;
  truncated: boolean;
}
export interface GistContent {
  files: GistFile[];
}

/** A merged PR that touched some of the queried paths (the "Prior PRs" read model). */
export interface MergedPullSummary {
  number: number;
  title: string;
  author: string;
  /** ISO timestamp. */
  mergedAt: string;
  /** The queried paths this PR touched. */
  filesOverlap: string[];
}

export interface ListMergedPullsOptions {
  /** A PR number to leave out (the PR being viewed). */
  excludeNumber?: number;
  /** Max results; defaults to 5. */
  limit?: number;
  /**
   * ISO time: only history before it counts (the viewed PR's opened_at). Without
   * it, a merged PR's own commits fill the newest slots of every file's history
   * and are then excluded, leaving nothing.
   */
  before?: string;
}

export interface GitHubClient {
  listPullRequests(repo: RepoRef): Promise<PrMeta[]>;
  getPullRequest(repo: RepoRef, n: number): Promise<PrDetail>;
  postReview(repo: RepoRef, n: number, review: GitHubReviewPayload): Promise<{ id: string }>;
  /** List inline review comments on a PR (for the "Files changed" tab). */
  listReviewComments(repo: RepoRef, n: number): Promise<PrReviewComment[]>;
  /** Create one inline review comment (or reply) on a PR; returns the new comment. */
  createReviewComment(
    repo: RepoRef,
    n: number,
    input: CreateReviewCommentInput,
  ): Promise<PrReviewComment>;
  openPullRequest(repo: RepoRef, payload: OpenPrPayload): Promise<{ url: string }>;
  /**
   * Commit `files` onto `branch` as ONE atomic commit (Git Data API: blobs →
   * tree → commit → ref). Creates the branch from `base` if missing, else
   * fast-forwards it. Idempotent: re-publishing just adds a new commit.
   */
  commitFiles(repo: RepoRef, payload: CommitFilesPayload): Promise<{ branch: string }>;
  /** The open PR whose head is `branch`, if any (so re-publish reuses it). */
  findOpenPr(repo: RepoRef, branch: string): Promise<{ url: string } | null>;
  /** Numeric id and default branch of `repo`. Rejects (403/404 in `details.status`) if unreadable. */
  getRepository(repo: RepoRef): Promise<RepositoryInfo>;
  /** Whether the Actions secret `name` exists: 200 → set, 404 → not_set, anything else → unknown. */
  actionsSecretStatus(repo: RepoRef, name: string): Promise<ActionsSecretStatus>;
  /** Completed runs of `workflowFile`, newest first. A missing workflow rejects with status 404. */
  listWorkflowRuns(
    repo: RepoRef,
    workflowFile: string,
    opts: ListWorkflowRunsOptions,
  ): Promise<WorkflowRunSummary[]>;
  listRunArtifacts(repo: RepoRef, runId: number): Promise<RunArtifactSummary[]>;
  /** Artifact zip bytes. Rejects when the body exceeds `maxBytes`. */
  downloadArtifact(repo: RepoRef, artifactId: number, maxBytes: number): Promise<Uint8Array>;
  getIssue(repo: RepoRef, n: number): Promise<IssueMeta>;
  /** Issues/PRs GitHub reports as closed by PR `n` (GraphQL `closingIssuesReferences`). */
  getClosingIssues(repo: RepoRef, n: number): Promise<LinkedRef[]>;
  /** Raw text of `path` at `ref` in `repo`. Rejects files above 1 MB. */
  getContent(repo: RepoRef, ref: string, path: string): Promise<string>;
  /** A gist's files (content may be truncated by GitHub; see `truncated`). */
  getGist(id: string): Promise<GistContent>;
  /** GET /user — for "posting as @user". */
  currentLogin(): Promise<string>;
  /**
   * Merged PRs that touched any of `paths` (most recent first), found through the
   * commit history of the first few paths. Rejects if any GitHub call fails.
   */
  listMergedPullsTouching(
    repo: RepoRef,
    paths: string[],
    opts?: ListMergedPullsOptions,
  ): Promise<MergedPullSummary[]>;
}

// ---------- DocFetcher (SSRF-safe web documents) ----------
/** Why a linked web document could not be read. Fixed vocabulary; never raw error text. */
export type DocFetchFailure =
  | 'blocked_address'
  | 'unsupported_scheme'
  | 'blocked_port'
  | 'too_many_redirects'
  | 'timeout'
  | 'requires_auth'
  | 'http_error'
  | 'unsupported_format'
  | 'no_readable_content'
  | 'network_error';

export type DocFetchResult =
  | { ok: true; text: string; truncated: boolean }
  | { ok: false; reason: DocFetchFailure };

export interface DocFetcher {
  /** Readable text of a public web page. Never throws; failures are `{ ok: false }`. */
  fetchText(url: string): Promise<DocFetchResult>;
}

// ---------- Git (simple-git, heavy) ----------
export interface CloneOptions {
  depth?: number;
  branch?: string;
}

export interface DiffHunk {
  file: string;
  oldStart: number;
  oldLines: number;
  newStart: number;
  newLines: number;
  /** Lines present in the *new* file covered by this hunk (for grounding). */
  newLineNumbers: number[];
}

export interface UnifiedDiff {
  raw: string;
  files: { path: string; additions: number; deletions: number; hunks: DiffHunk[] }[];
}

export interface BlameLine {
  line: number;
  sha: string;
  author: string;
  date: string;
  summary: string;
}

export interface GitCommit {
  sha: string;
  message: string;
  author: string;
  date: string;
}

export interface GitClient {
  clone(repo: RepoRef, url: string, opts?: CloneOptions): Promise<{ path: string }>;
  fetchPullHead(repo: RepoRef, n: number): Promise<void>;
  /**
   * Fetch the tip of `branch` into `refs/remotes/origin/<branch>` only. Never
   * moves HEAD or the working tree (unlike `sync`, which resets the checkout
   * repo-intel indexes), so it is safe before any diff. A review diffs
   * `origin/<base>...head`: a base older than the PR's fork point would pull
   * every commit merged since into the diff.
   */
  fetchBranch(repo: RepoRef, branch: string): Promise<void>;
  /**
   * Resync an already-cloned repo to the tip of `branch`: fetch from origin and
   * advance the local working tree to `origin/<branch>`. Unlike `clone`'s bare
   * `fetch` (which only moves remote-tracking refs), this moves local HEAD so a
   * subsequent index reflects the latest code. Returns the new HEAD sha.
   */
  sync(repo: RepoRef, branch: string): Promise<{ head: string }>;
  currentHead(repo: RepoRef): Promise<string>;
  diff(repo: RepoRef, base: string, head: string): Promise<UnifiedDiff>;
  /**
   * Names of files changed between two commits (`git diff --name-only base..head`).
   * Two-dot form is intentional — we want files reachable from `head` but not `base`,
   * matching the incremental indexer's "what moved since last_indexed_sha?" semantics.
   * Returns an empty array when the two refs resolve to the same commit.
   */
  diffNameOnly(repo: RepoRef, base: string, head: string): Promise<string[]>;
  blame(repo: RepoRef, path: string): Promise<BlameLine[]>;
  log(repo: RepoRef, path?: string): Promise<GitCommit[]>;
  readFile(repo: RepoRef, path: string): Promise<string>;
  /**
   * Read a file as committed at `ref` (a 7–40 char hex sha), never the working
   * tree. `null` when the path doesn't exist at that commit. Throws on an unsafe
   * ref/path or a blob above 1 MB.
   */
  readFileAt(repo: RepoRef, ref: string, path: string): Promise<string | null>;
  clonePathFor(repo: RepoRef): string;
}

// ---------- CodeIndex (ripgrep + tree-sitter) ----------
export interface CodeMatch {
  path: string;
  line: number;
  text: string;
}

export interface CodeSymbol {
  path: string;
  name: string;
  kind: string;
  line: number;
}

export interface CodeReference {
  fromPath: string;
  toSymbol: string;
  line: number;
}

export interface CodeIndex {
  grep(repo: RepoRef, pattern: string): Promise<CodeMatch[]>;
  symbols(repo: RepoRef): Promise<CodeSymbol[]>;
  references(repo: RepoRef, symbol: string): Promise<CodeReference[]>;
}

// ---------- Auth (pluggable; MVP = LocalNoAuthProvider) ----------
export interface AuthUser {
  id: string;
  email: string;
  name: string;
}

export interface AuthWorkspace {
  id: string;
  name: string;
}

export interface AuthProvider {
  currentUser(req: unknown): Promise<AuthUser>;
  currentWorkspace(req: unknown): Promise<AuthWorkspace>;
}

// ---------- Secrets (pluggable; MVP = LocalSecretsProvider) ----------
export type SecretKey =
  | 'OPENAI_API_KEY'
  | 'ANTHROPIC_API_KEY'
  | 'GITHUB_TOKEN'
  | 'DATABASE_URL'
  | (string & {});

export interface SecretsProvider {
  get(key: SecretKey): Promise<string | undefined>;
  /**
   * Persist a secret (BYO key entered via the UI). Optional — read-only
   * providers (e.g. the env-only MVP backend) may omit it.
   */
  set?(key: SecretKey, value: string): Promise<void>;
}

// ---------- Background jobs (MVP = Postgres-backed JobRunner) ----------
/** Runs one job; `payload` is whatever was enqueued (the handler validates it). */
export type JobHandler = (payload: unknown, ctx: { jobId: string }) => Promise<void>;

export interface EnqueuedJob {
  id: string;
  /** Resolves when the job finishes (or rejects if it ultimately fails). */
  done: Promise<void>;
}

/**
 * Queue of background work (clone, indexing, ...) by kind. Handlers are
 * registered once in the composition root; `enqueue` throws when no handler
 * is registered for `kind`.
 */
export interface JobQueue {
  register(kind: string, handler: JobHandler): void;
  enqueue(workspaceId: string, kind: string, payload: unknown): Promise<EnqueuedJob>;
}
