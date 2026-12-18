import type { z } from 'zod';
import type { CloneReader, WalkResult } from '../modules/repo-intel/ports.js';
import type { ContextFilesPort, ContextReadResult } from '../modules/project-context/ports.js';
import type { RunnerBundleSource } from '../modules/ci/ports.js';
import type {
  LLMProvider,
  ModelInfo,
  CompletionRequest,
  CompletionResult,
  StructuredRequest,
  StructuredResult,
  Embedder,
  GitHubClient,
  RepoRef,
  PrMeta,
  PrDetail,
  GitHubReviewPayload,
  CreateReviewCommentInput,
  PrReviewComment,
  OpenPrPayload,
  CommitFilesPayload,
  IssueMeta,
  LinkedRef,
  GistContent,
  MergedPullSummary,
  RepositoryInfo,
  ActionsSecretStatus,
  WorkflowRunSummary,
  ListWorkflowRunsOptions,
  RunArtifactSummary,
  ListMergedPullsOptions,
  DocFetcher,
  DocFetchResult,
  GitClient,
  CloneOptions,
  UnifiedDiff,
  BlameLine,
  GitCommit,
  CodeIndex,
  CodeMatch,
  CodeSymbol,
  CodeReference,
  AuthProvider,
  AuthUser,
  AuthWorkspace,
  SecretsProvider,
  SecretKey,
  JobQueue,
  JobHandler,
  EnqueuedJob,
} from '@devdigest/shared';
import { parseUnifiedDiff } from '../modules/reviews/diff.js';
import { ExternalServiceError } from '../platform/errors.js';

/**
 * Deterministic MOCK adapters for tests/dev — NO real network. Each mirrors the
 * adapter interface. The mock LLM returns a caller-supplied fixture (or a default)
 * for completeStructured, so review/grounding flows can be tested end-to-end.
 */

// ---------- Mock LLM ----------
export interface MockLLMOptions {
  models?: ModelInfo[];
  /** Fixture returned by completeStructured (validated against the schema). */
  structured?: unknown;
  /**
   * Per-schemaName fixtures, looked up by req.schemaName (e.g. the conventions
   * extractor's single 'ConventionExtraction' call); falls back to `structured`
   * when no entry matches.
   */
  structuredBySchema?: Record<string, unknown>;
  completionText?: string;
  embedding?: number[];
}

export class MockLLMProvider implements LLMProvider {
  readonly id: 'openai' | 'anthropic';
  public calls: { method: string; req: unknown }[] = [];

  constructor(
    id: 'openai' | 'anthropic' = 'openai',
    private opts: MockLLMOptions = {},
  ) {
    this.id = id;
  }

  async listModels(): Promise<ModelInfo[]> {
    this.calls.push({ method: 'listModels', req: null });
    return (
      this.opts.models ?? [
        { id: 'gpt-4.1', provider: this.id === 'anthropic' ? 'anthropic' : 'openai' },
      ]
    );
  }

  async complete(req: CompletionRequest): Promise<CompletionResult> {
    this.calls.push({ method: 'complete', req });
    return {
      text: this.opts.completionText ?? 'mock completion',
      model: req.model,
      tokensIn: 100,
      tokensOut: 50,
      costUsd: 0.001,
    };
  }

  async completeStructured<T>(req: StructuredRequest<T>): Promise<StructuredResult<T>> {
    this.calls.push({ method: 'completeStructured', req });
    const fixture = this.opts.structuredBySchema?.[req.schemaName] ?? this.opts.structured ?? {};
    const parsed = (req.schema as z.ZodType<T>).safeParse(fixture);
    if (!parsed.success) {
      throw new Error(`MockLLMProvider fixture failed schema: ${parsed.error.message}`);
    }
    return {
      data: parsed.data,
      model: req.model,
      tokensIn: 100,
      tokensOut: 50,
      costUsd: 0.001,
      raw: JSON.stringify(fixture),
      attempts: 1,
    };
  }

  async embed(texts: string[]): Promise<number[][]> {
    this.calls.push({ method: 'embed', req: texts });
    return texts.map(() => this.opts.embedding ?? new Array(1536).fill(0));
  }
}

// ---------- Mock Embedder ----------
export class MockEmbedder implements Embedder {
  readonly dims = 1536;
  async embed(texts: string[]): Promise<number[][]> {
    return texts.map((_, i) => new Array(1536).fill(0).map((_, j) => (i + j) % 2));
  }
}

// ---------- Mock GitHub ----------
export interface MockGitHubOptions {
  pulls?: PrMeta[];
  detail?: Partial<PrDetail>;
  login?: string;
  /** Existing inline review comments returned by listReviewComments. */
  comments?: PrReviewComment[];
  /** Returned by getClosingIssues. */
  closingIssues?: LinkedRef[];
  /** File text by `owner/name:path`, returned by getContent (missing → ExternalServiceError). */
  contents?: Record<string, string>;
  /** Gists by id, returned by getGist (missing → ExternalServiceError). */
  gists?: Record<string, GistContent>;
  /** Merged PRs returned by listMergedPullsTouching (filtered like the real adapter). */
  mergedPulls?: MergedPullSummary[];
  /** Returned by getRepository (default: id 1, `<owner>/<name>`, branch `main`). */
  repository?: Partial<RepositoryInfo>;
  /** Per-secret status for actionsSecretStatus (default `not_set`). */
  secretStatus?: Record<string, ActionsSecretStatus>;
  /** Returned by listWorkflowRuns. */
  workflowRuns?: WorkflowRunSummary[];
  /** Returned by listRunArtifacts, by run id. */
  artifacts?: Record<number, RunArtifactSummary[]>;
  /** Bytes returned by downloadArtifact, by artifact id (missing → ExternalServiceError). */
  artifactZips?: Record<number, Uint8Array>;
}

export class MockGitHubClient implements GitHubClient {
  public posted: { n: number; review: GitHubReviewPayload }[] = [];
  public openedPrs: OpenPrPayload[] = [];
  public committed: CommitFilesPayload[] = [];
  public createdComments: CreateReviewCommentInput[] = [];
  public secretChecks: { repo: RepoRef; name: string }[] = [];
  public workflowRunCalls: { repo: RepoRef; workflowFile: string; opts: ListWorkflowRunsOptions }[] = [];
  public downloads: { artifactId: number; maxBytes: number }[] = [];
  public historyCalls: { paths: string[]; opts: ListMergedPullsOptions | undefined }[] = [];

  constructor(private opts: MockGitHubOptions = {}) {}

  async listPullRequests(_repo: RepoRef): Promise<PrMeta[]> {
    return (
      this.opts.pulls ?? [
        {
          number: 482,
          title: 'Add rate limiting to public API endpoints',
          author: 'marisa.koch',
          branch: 'feat/rate-limit-public',
          base: 'main',
          head_sha: 'a1b2c3d4',
          additions: 247,
          deletions: 38,
          files_count: 9,
          status: 'open',
          opened_at: '2026-06-01T00:00:00Z',
          updated_at: '2026-06-01T03:00:00Z',
        },
      ]
    );
  }

  async getPullRequest(_repo: RepoRef, n: number): Promise<PrDetail> {
    const base: PrDetail = {
      number: n,
      title: 'Add rate limiting to public API endpoints',
      author: 'marisa.koch',
      branch: 'feat/rate-limit-public',
      base: 'main',
      head_sha: 'a1b2c3d4',
      additions: 247,
      deletions: 38,
      files_count: 9,
      status: 'open',
      body: 'Add rate limiting. Closes #471.',
      files: [
        {
          path: 'src/config.ts',
          additions: 4,
          deletions: 0,
          patch: '@@ -10,3 +10,4 @@\n   port: 3000,\n+  stripeKey: "sk_live_xxx",\n   redisUrl: x,',
        },
      ],
      commits: [
        { sha: 'a1b2c3d4', message: 'Add limiter', author: 'marisa.koch', committed_at: null },
      ],
      linked_issue: null,
    };
    return { ...base, ...this.opts.detail };
  }

  async postReview(_repo: RepoRef, n: number, review: GitHubReviewPayload): Promise<{ id: string }> {
    this.posted.push({ n, review });
    return { id: `mock-review-${n}` };
  }

  async listReviewComments(_repo: RepoRef, _n: number): Promise<PrReviewComment[]> {
    return this.opts.comments ?? [];
  }

  async createReviewComment(
    _repo: RepoRef,
    _n: number,
    input: CreateReviewCommentInput,
  ): Promise<PrReviewComment> {
    this.createdComments.push(input);
    return {
      id: this.createdComments.length,
      path: input.path,
      line: input.line,
      original_line: input.line,
      side: input.side ?? 'RIGHT',
      body: input.body,
      user: this.opts.login ?? 'mock-user',
      created_at: '2026-06-01T00:00:00Z',
      html_url: `https://github.com/mock/mock/pull/1#discussion_r${this.createdComments.length}`,
      in_reply_to_id: input.inReplyTo ?? null,
      is_outdated: false,
    };
  }

  async openPullRequest(_repo: RepoRef, payload: OpenPrPayload): Promise<{ url: string }> {
    this.openedPrs.push(payload);
    return { url: 'https://github.com/mock/mock/pull/1' };
  }

  async commitFiles(_repo: RepoRef, payload: CommitFilesPayload): Promise<{ branch: string }> {
    this.committed.push(payload);
    return { branch: payload.branch };
  }

  async findOpenPr(_repo: RepoRef, branch: string): Promise<{ url: string } | null> {
    const pr = this.openedPrs.find((p) => p.head === branch);
    return pr ? { url: 'https://github.com/mock/mock/pull/1' } : null;
  }

  async getRepository(repo: RepoRef): Promise<RepositoryInfo> {
    return {
      id: 1,
      fullName: `${repo.owner}/${repo.name}`,
      defaultBranch: 'main',
      ...this.opts.repository,
    };
  }

  async actionsSecretStatus(repo: RepoRef, name: string): Promise<ActionsSecretStatus> {
    this.secretChecks.push({ repo, name });
    return this.opts.secretStatus?.[name] ?? 'not_set';
  }

  async listWorkflowRuns(
    repo: RepoRef,
    workflowFile: string,
    opts: ListWorkflowRunsOptions,
  ): Promise<WorkflowRunSummary[]> {
    this.workflowRunCalls.push({ repo, workflowFile, opts });
    return this.opts.workflowRuns ?? [];
  }

  async listRunArtifacts(_repo: RepoRef, runId: number): Promise<RunArtifactSummary[]> {
    return this.opts.artifacts?.[runId] ?? [];
  }

  async downloadArtifact(_repo: RepoRef, artifactId: number, maxBytes: number): Promise<Uint8Array> {
    this.downloads.push({ artifactId, maxBytes });
    const zip = this.opts.artifactZips?.[artifactId];
    if (!zip) throw new ExternalServiceError(`artifact ${artifactId} not found`);
    if (zip.length > maxBytes) throw new ExternalServiceError(`artifact ${artifactId} is too large`);
    return zip;
  }

  async getIssue(_repo: RepoRef, n: number): Promise<IssueMeta> {
    return { number: n, title: `Issue #${n}`, body: 'mock issue', state: 'open' };
  }

  async getClosingIssues(_repo: RepoRef, _n: number): Promise<LinkedRef[]> {
    return this.opts.closingIssues ?? [];
  }

  async getContent(repo: RepoRef, _ref: string, path: string): Promise<string> {
    const text = this.opts.contents?.[`${repo.owner}/${repo.name}:${path}`];
    if (text === undefined) throw new ExternalServiceError(`${path} not found`);
    return text;
  }

  async getGist(id: string): Promise<GistContent> {
    const gist = this.opts.gists?.[id];
    if (!gist) throw new ExternalServiceError(`gist ${id} not found`);
    return gist;
  }

  async currentLogin(): Promise<string> {
    return this.opts.login ?? 'mock-user';
  }

  async listMergedPullsTouching(
    _repo: RepoRef,
    paths: string[],
    opts?: ListMergedPullsOptions,
  ): Promise<MergedPullSummary[]> {
    this.historyCalls.push({ paths, opts });
    return (this.opts.mergedPulls ?? [])
      .filter((p) => p.number !== opts?.excludeNumber)
      .filter((p) => !opts?.before || Date.parse(p.mergedAt) < Date.parse(opts.before))
      .sort((a, b) => Date.parse(b.mergedAt) - Date.parse(a.mergedAt) || b.number - a.number)
      .slice(0, opts?.limit ?? 5);
  }
}

// ---------- Mock DocFetcher ----------
/** Returns canned results by URL; an unknown URL is a `network_error`. Records every call. */
export class MockDocFetcher implements DocFetcher {
  public fetched: string[] = [];

  constructor(private results: Record<string, DocFetchResult> = {}) {}

  async fetchText(url: string): Promise<DocFetchResult> {
    this.fetched.push(url);
    return this.results[url] ?? { ok: false, reason: 'network_error' };
  }
}

// ---------- Mock Git ----------
export interface MockGitOptions {
  diff?: string;
  files?: Record<string, string>;
  /** Name-only diff result (drives the incremental indexer's "changed files since X" path). */
  diffNameOnly?: string[];
  /** Override `currentHead()` so tests can simulate "sha unchanged since last index". */
  head?: string;
  /** Head `currentHead()` returns AFTER `sync()` runs — simulates fetch+reset advancing HEAD. */
  syncedHead?: string;
  /** Committed file contents by path, returned by `readFileAt` (any ref). Missing path → null. */
  filesAt?: Record<string, string>;
}

export class MockGitClient implements GitClient {
  public cloned: { repo: RepoRef; url: string }[] = [];
  public syncs: { repo: RepoRef; branch: string }[] = [];
  public branchFetches: { repo: RepoRef; branch: string }[] = [];
  public readAtCalls: { repo: RepoRef; ref: string; path: string }[] = [];
  private syncedHead?: string;

  constructor(private opts: MockGitOptions = {}) {}

  clonePathFor(repo: RepoRef): string {
    return `/mock/clones/${repo.owner}/${repo.name}`;
  }
  async clone(repo: RepoRef, url: string, _opts?: CloneOptions): Promise<{ path: string }> {
    this.cloned.push({ repo, url });
    return { path: this.clonePathFor(repo) };
  }
  async fetchPullHead(): Promise<void> {}
  async fetchBranch(repo: RepoRef, branch: string): Promise<void> {
    this.branchFetches.push({ repo, branch });
  }
  async sync(repo: RepoRef, branch: string): Promise<{ head: string }> {
    this.syncs.push({ repo, branch });
    // After a sync, HEAD advances to syncedHead (or stays at head if unset).
    this.syncedHead = this.opts.syncedHead ?? this.opts.head ?? 'a1b2c3d4';
    return { head: this.syncedHead };
  }
  async currentHead(): Promise<string> {
    return this.syncedHead ?? this.opts.head ?? 'a1b2c3d4';
  }
  async diffNameOnly(): Promise<string[]> {
    return this.opts.diffNameOnly ?? [];
  }
  async diff(): Promise<UnifiedDiff> {
    const raw =
      this.opts.diff ??
      'diff --git a/src/config.ts b/src/config.ts\n--- a/src/config.ts\n+++ b/src/config.ts\n@@ -10,3 +10,4 @@\n   port: 3000,\n+  stripeKey: "sk_live_xxx",\n   redisUrl: x,';
    return parseUnifiedDiff(raw);
  }
  async blame(): Promise<BlameLine[]> {
    return [{ line: 1, sha: 'a1b2c3d4', author: 'marisa.koch', date: '2026-06-01', summary: 'init' }];
  }
  async log(): Promise<GitCommit[]> {
    return [{ sha: 'a1b2c3d4', message: 'init', author: 'marisa.koch', date: '2026-06-01' }];
  }
  async readFile(_repo: RepoRef, path: string): Promise<string> {
    return this.opts.files?.[path] ?? '';
  }
  async readFileAt(repo: RepoRef, ref: string, path: string): Promise<string | null> {
    this.readAtCalls.push({ repo, ref, path });
    return this.opts.filesAt?.[path] ?? null;
  }
}

// ---------- Mock CodeIndex ----------
export class MockCodeIndex implements CodeIndex {
  async grep(_repo: RepoRef, pattern: string): Promise<CodeMatch[]> {
    return [{ path: 'src/config.ts', line: 12, text: `match for ${pattern}` }];
  }
  async symbols(_repo: RepoRef): Promise<CodeSymbol[]> {
    return [{ path: 'src/middleware/ratelimit.ts', name: 'rateLimit', kind: 'function', line: 25 }];
  }
  async references(_repo: RepoRef, symbol: string): Promise<CodeReference[]> {
    return [{ fromPath: 'src/api/public/index.ts', toSymbol: symbol, line: 23 }];
  }
}

// ---------- Mock Auth / Secrets ----------
export class MockAuthProvider implements AuthProvider {
  constructor(
    private user: AuthUser = { id: 'u1', email: 'you@local', name: 'You' },
    private workspace: AuthWorkspace = { id: 'w1', name: 'default' },
  ) {}
  async currentUser(): Promise<AuthUser> {
    return this.user;
  }
  async currentWorkspace(): Promise<AuthWorkspace> {
    return this.workspace;
  }
}

export class MockSecretsProvider implements SecretsProvider {
  constructor(private secrets: Partial<Record<string, string>> = {}) {}
  async get(key: SecretKey): Promise<string | undefined> {
    return this.secrets[key as string];
  }
}

// ---------- Mock job queue ----------
/**
 * In-memory `JobQueue`: records every enqueue. Like the real JobRunner it
 * throws when no handler is registered for a kind (pass `strict: false` to
 * accept any kind). Handlers are NOT run unless `runJobs: true`.
 */
export class MockJobQueue implements JobQueue {
  public enqueued: { workspaceId: string; kind: string; payload: unknown }[] = [];
  private handlers = new Map<string, JobHandler>();

  constructor(private opts: { strict?: boolean; runJobs?: boolean } = {}) {}

  register(kind: string, handler: JobHandler): void {
    this.handlers.set(kind, handler);
  }

  async enqueue(workspaceId: string, kind: string, payload: unknown): Promise<EnqueuedJob> {
    const handler = this.handlers.get(kind);
    if (!handler && this.opts.strict !== false) {
      throw new Error(`No job handler registered for kind '${kind}'`);
    }
    this.enqueued.push({ workspaceId, kind, payload });
    const id = `job-${this.enqueued.length}`;
    const done = this.opts.runJobs && handler ? handler(payload, { jobId: id }) : Promise.resolve();
    return { id, done };
  }
}

// ---------- Mock clone reader (repo-intel) ----------
/**
 * In-memory `CloneReader`: `files` maps repo-relative paths to contents, for
 * any clone path. `walk` lists every path (sorted) without the real walk's
 * extension / size filters; `readFile` returns `null` for unknown paths, like
 * a refused contained read.
 */
export class MockCloneReader implements CloneReader {
  public reads: string[] = [];

  constructor(private files: Record<string, string> = {}) {}

  async readFile(_clonePath: string, relPath: string): Promise<string | null> {
    this.reads.push(relPath);
    return this.files[relPath] ?? null;
  }

  async walk(_clonePath: string): Promise<WalkResult> {
    const files = Object.keys(this.files).sort();
    return { files, stats: { totalCandidates: files.length, skippedTooLarge: 0, bounded: 0 } };
  }
}

// ---------- Mock context files (project-context) ----------
/**
 * In-memory `ContextFilesPort`: `files` maps repo-relative paths to contents
 * (or a refusal reason), for any root. `list` applies `match` to every path;
 * `read` returns `missing` for unknown paths.
 */
export class MockContextFiles implements ContextFilesPort {
  public reads: string[] = [];

  constructor(
    private files: Record<string, string | { reason: Exclude<ContextReadResult, { ok: true }>['reason'] }> = {},
  ) {}

  async list(
    _root: string,
    opts: { match: (relPath: string) => boolean; excludedDirs: readonly string[] },
  ): Promise<{ path: string; sizeBytes: number }[] | null> {
    return Object.entries(this.files)
      .filter(([path]) => opts.match(path))
      .map(([path, v]) => ({ path, sizeBytes: typeof v === 'string' ? Buffer.byteLength(v) : 0 }));
  }

  async read(_root: string, rel: string): Promise<ContextReadResult> {
    this.reads.push(rel);
    const v = this.files[rel];
    if (v === undefined) return { ok: false, reason: 'missing' };
    return typeof v === 'string' ? { ok: true, text: v } : { ok: false, reason: v.reason };
  }
}

// ---------- Mock runner bundle ----------
/** `RunnerBundleSource` returning a fixed string (`null` = the bundle was never built). */
export class MockRunnerBundleSource implements RunnerBundleSource {
  constructor(private contents: string | null = 'console.log("mock devdigest runner");\n') {}
  async read(): Promise<string | null> {
    return this.contents;
  }
}
