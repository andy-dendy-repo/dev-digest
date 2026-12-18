import { posix } from 'node:path';
import { Octokit } from 'octokit';
import type {
  GitHubClient,
  RepoRef,
  PrMeta,
  PrDetail,
  PrStatus,
  GitHubReviewPayload,
  CreateReviewCommentInput,
  PrReviewComment,
  OpenPrPayload,
  CommitFilesPayload,
  IssueMeta,
  LinkedRef,
  GistContent,
  MergedPullSummary,
  ListMergedPullsOptions,
  RepositoryInfo,
  ActionsSecretStatus,
  WorkflowRunSummary,
  ListWorkflowRunsOptions,
  RunArtifactSummary,
} from '@devdigest/shared';
import { withRetry, withTimeout } from '../../platform/resilience.js';
import { translateGitHubError } from './errors.js';
import { ExternalServiceError, ValidationError } from '../../platform/errors.js';
import { closingIssueNumbers } from '../../modules/intent/domain.js';

const TIMEOUT = 30_000;
const CONTENT_MAX_BYTES = 1024 * 1024;
/** Prior-PR lookup bounds (GitHub-API-shaped: ~20 requests at most per call). */
const HISTORY_MAX_PATHS = 5;
const HISTORY_COMMITS_PER_PATH = 10;
const HISTORY_MAX_SHAS = 15;
const HISTORY_DEFAULT_LIMIT = 5;

function mapStatus(state: string, merged: boolean | undefined): PrStatus {
  if (merged) return 'merged';
  if (state === 'closed') return 'closed';
  return 'open';
}

/**
 * GitHubClient over Octokit REST — thin. PAT auth (fine-grained).
 * Reads PR list/detail/files/commits/issue; posts reviews; opens PRs.
 */
export class OctokitGitHubClient implements GitHubClient {
  private octokit: Octokit;

  /** `opts.fetch` lets tests stub the transport; production uses the global fetch. */
  constructor(token: string, opts: { fetch?: typeof fetch } = {}) {
    this.octokit = new Octokit({
      auth: token,
      ...(opts.fetch ? { request: { fetch: opts.fetch } } : {}),
    });
  }

  /** Retry transient failures, then translate whatever is left (see errors.ts). */
  private call<T>(fn: () => Promise<T>): Promise<T> {
    return withRetry(fn).catch(translateGitHubError);
  }

  async listPullRequests(repo: RepoRef): Promise<PrMeta[]> {
    return this.call(() =>
      withTimeout(
        (async () => {
          // Fetch open + recently merged/closed (most-recently-updated first) so
          // the list shows which PRs are merged vs still open — not just open.
          const res = await this.octokit.rest.pulls.list({
            owner: repo.owner,
            repo: repo.name,
            state: 'all',
            sort: 'updated',
            direction: 'desc',
            per_page: 50,
          });
          return res.data.map((pr) => ({
            number: pr.number,
            title: pr.title,
            author: pr.user?.login ?? 'unknown',
            branch: pr.head.ref,
            base: pr.base.ref,
            head_sha: pr.head.sha,
            additions: 0,
            deletions: 0,
            files_count: 0, // not present on the list payload; populated by getPullRequest
            status: mapStatus(pr.state, Boolean(pr.merged_at)) as PrStatus,
            opened_at: pr.created_at,
            updated_at: pr.updated_at,
          }));
        })(),
        TIMEOUT,
      ),
    );
  }

  async getPullRequest(repo: RepoRef, n: number): Promise<PrDetail> {
    return this.call(() =>
      withTimeout(
        (async () => {
          const { data: pr } = await this.octokit.rest.pulls.get({
            owner: repo.owner,
            repo: repo.name,
            pull_number: n,
          });
          const { data: files } = await this.octokit.rest.pulls.listFiles({
            owner: repo.owner,
            repo: repo.name,
            pull_number: n,
            per_page: 100,
          });
          const { data: commits } = await this.octokit.rest.pulls.listCommits({
            owner: repo.owner,
            repo: repo.name,
            pull_number: n,
            per_page: 100,
          });
          const linkedIssue = await this.resolveLinkedIssue(repo, pr.body ?? '');
          return {
            number: pr.number,
            title: pr.title,
            author: pr.user?.login ?? 'unknown',
            branch: pr.head.ref,
            base: pr.base.ref,
            head_sha: pr.head.sha,
            additions: pr.additions,
            deletions: pr.deletions,
            files_count: pr.changed_files,
            status: mapStatus(pr.state, Boolean(pr.merged_at)) as PrStatus,
            opened_at: pr.created_at,
            updated_at: pr.updated_at,
            body: pr.body,
            files: files.map((f) => ({
              path: f.filename,
              additions: f.additions,
              deletions: f.deletions,
              patch: f.patch,
            })),
            commits: commits.map((c) => ({
              sha: c.sha,
              message: c.commit.message,
              author: c.commit.author?.name ?? c.author?.login ?? 'unknown',
              committed_at: c.commit.author?.date,
            })),
            linked_issue: linkedIssue,
          };
        })(),
        TIMEOUT,
      ),
    );
  }

  /** Linked issue: the first issue the PR body closes (closing keyword + #N / owner/repo#N / URL). */
  private async resolveLinkedIssue(repo: RepoRef, body: string): Promise<IssueMeta | undefined> {
    const [n] = closingIssueNumbers(body, repo);
    if (n === undefined) return undefined;
    try {
      return await this.getIssue(repo, n);
    } catch {
      return undefined;
    }
  }

  async postReview(
    repo: RepoRef,
    n: number,
    review: GitHubReviewPayload,
  ): Promise<{ id: string }> {
    return this.call(() =>
      withTimeout(
        (async () => {
          const res = await this.octokit.rest.pulls.createReview({
            owner: repo.owner,
            repo: repo.name,
            pull_number: n,
            body: review.body,
            event: review.event,
            comments: review.comments?.map((c) => ({
              path: c.path,
              line: c.line,
              body: c.body,
            })),
          });
          return { id: String(res.data.id) };
        })(),
        TIMEOUT,
      ),
    );
  }

  /** Shape an Octokit review-comment payload into our DTO. */
  private mapReviewComment(c: {
    id: number;
    path: string;
    line?: number | null;
    original_line?: number | null;
    side?: string | null;
    body: string;
    user: { login: string } | null;
    created_at: string;
    html_url: string;
    in_reply_to_id?: number;
  }): PrReviewComment {
    return {
      id: c.id,
      path: c.path,
      line: c.line ?? null,
      original_line: c.original_line ?? null,
      side: c.side === 'LEFT' ? 'LEFT' : 'RIGHT',
      body: c.body,
      user: c.user?.login ?? 'unknown',
      created_at: c.created_at,
      html_url: c.html_url,
      in_reply_to_id: c.in_reply_to_id ?? null,
      // GitHub drops `line` when the comment can no longer be placed on the diff.
      is_outdated: c.line == null,
    };
  }

  async listReviewComments(repo: RepoRef, n: number): Promise<PrReviewComment[]> {
    return this.call(() =>
      withTimeout(
        (async () => {
          const res = await this.octokit.rest.pulls.listReviewComments({
            owner: repo.owner,
            repo: repo.name,
            pull_number: n,
            per_page: 100,
          });
          return res.data.map((c) => this.mapReviewComment(c));
        })(),
        TIMEOUT,
      ),
    );
  }

  async createReviewComment(
    repo: RepoRef,
    n: number,
    input: CreateReviewCommentInput,
  ): Promise<PrReviewComment> {
    return this.call(() =>
      withTimeout(
        (async () => {
          if (input.inReplyTo != null) {
            const res = await this.octokit.rest.pulls.createReplyForReviewComment({
              owner: repo.owner,
              repo: repo.name,
              pull_number: n,
              comment_id: input.inReplyTo,
              body: input.body,
            });
            return this.mapReviewComment(res.data);
          }
          const res = await this.octokit.rest.pulls.createReviewComment({
            owner: repo.owner,
            repo: repo.name,
            pull_number: n,
            commit_id: input.commitId,
            path: input.path,
            line: input.line,
            side: input.side ?? 'RIGHT',
            body: input.body,
          });
          return this.mapReviewComment(res.data);
        })(),
        TIMEOUT,
      ),
    );
  }

  async openPullRequest(repo: RepoRef, payload: OpenPrPayload): Promise<{ url: string }> {
    return this.call(() =>
      withTimeout(
        (async () => {
          const res = await this.octokit.rest.pulls.create({
            owner: repo.owner,
            repo: repo.name,
            title: payload.title,
            head: payload.head,
            base: payload.base,
            body: payload.body,
          });
          return { url: res.data.html_url };
        })(),
        TIMEOUT,
      ),
    );
  }

  async commitFiles(
    repo: RepoRef,
    payload: CommitFilesPayload,
  ): Promise<{ branch: string }> {
    return this.call(() =>
      withTimeout(
        (async () => {
          const owner = repo.owner;
          const name = repo.name;
          const g = this.octokit.rest.git;

          // Parent commit: the target branch if it already exists, else the base.
          let parentSha: string;
          let branchExists = false;
          try {
            const ref = await g.getRef({ owner, repo: name, ref: `heads/${payload.branch}` });
            parentSha = ref.data.object.sha;
            branchExists = true;
          } catch (err) {
            // Only a missing branch falls back to base; 403 etc. must surface.
            if ((err as { status?: unknown })?.status !== 404) throw err;
            const baseRef = await g.getRef({ owner, repo: name, ref: `heads/${payload.base}` });
            parentSha = baseRef.data.object.sha;
          }

          // New tree layered on the parent's tree (so unrelated files are kept).
          const parentCommit = await g.getCommit({ owner, repo: name, commit_sha: parentSha });
          const tree = await g.createTree({
            owner,
            repo: name,
            base_tree: parentCommit.data.tree.sha,
            tree: payload.files.map((f) => ({
              path: f.path,
              mode: '100644',
              type: 'blob',
              content: f.contents,
            })),
          });

          const commit = await g.createCommit({
            owner,
            repo: name,
            message: payload.message,
            tree: tree.data.sha,
            parents: [parentSha],
          });

          if (branchExists) {
            await g.updateRef({
              owner,
              repo: name,
              ref: `heads/${payload.branch}`,
              sha: commit.data.sha,
              force: true,
            });
          } else {
            await g.createRef({
              owner,
              repo: name,
              ref: `refs/heads/${payload.branch}`,
              sha: commit.data.sha,
            });
          }
          return { branch: payload.branch };
        })(),
        TIMEOUT,
      ),
    );
  }

  async findOpenPr(repo: RepoRef, branch: string): Promise<{ url: string } | null> {
    return this.call(() =>
      withTimeout(
        (async () => {
          const res = await this.octokit.rest.pulls.list({
            owner: repo.owner,
            repo: repo.name,
            state: 'open',
            head: `${repo.owner}:${branch}`,
            per_page: 1,
          });
          const pr = res.data[0];
          return pr ? { url: pr.html_url } : null;
        })(),
        TIMEOUT,
      ),
    );
  }

  async getRepository(repo: RepoRef): Promise<RepositoryInfo> {
    const res = await this.call(() =>
      withTimeout(this.octokit.rest.repos.get({ owner: repo.owner, repo: repo.name }), TIMEOUT),
    );
    return {
      id: res.data.id,
      fullName: res.data.full_name,
      defaultBranch: res.data.default_branch,
    };
  }

  async actionsSecretStatus(repo: RepoRef, name: string): Promise<ActionsSecretStatus> {
    try {
      await this.call(() =>
        withTimeout(
          this.octokit.request('GET /repos/{owner}/{repo}/actions/secrets/{secret_name}', {
            owner: repo.owner,
            repo: repo.name,
            secret_name: name,
          }),
          TIMEOUT,
        ),
      );
      return 'set';
    } catch (err) {
      const status = (err as { details?: { status?: unknown } })?.details?.status;
      return status === 404 ? 'not_set' : 'unknown';
    }
  }

  async listWorkflowRuns(
    repo: RepoRef,
    workflowFile: string,
    opts: ListWorkflowRunsOptions,
  ): Promise<WorkflowRunSummary[]> {
    const res = await this.call(() =>
      withTimeout(
        this.octokit.rest.actions.listWorkflowRuns({
          owner: repo.owner,
          repo: repo.name,
          workflow_id: workflowFile,
          event: opts.event,
          status: opts.status,
          per_page: opts.perPage,
        }),
        TIMEOUT,
      ),
    );
    return res.data.workflow_runs.map((run) => ({
      id: run.id,
      headSha: run.head_sha,
      conclusion: run.conclusion,
      htmlUrl: run.html_url,
      prNumbers: (run.pull_requests ?? []).map((pr) => pr.number),
      repositoryFullName: run.repository.full_name,
      startedAt: run.run_started_at ?? null,
    }));
  }

  async listRunArtifacts(repo: RepoRef, runId: number): Promise<RunArtifactSummary[]> {
    const res = await this.call(() =>
      withTimeout(
        this.octokit.rest.actions.listWorkflowRunArtifacts({
          owner: repo.owner,
          repo: repo.name,
          run_id: runId,
          per_page: 100,
        }),
        TIMEOUT,
      ),
    );
    return res.data.artifacts.map((a) => ({
      id: a.id,
      name: a.name,
      sizeInBytes: a.size_in_bytes,
      expired: a.expired,
    }));
  }

  async downloadArtifact(repo: RepoRef, artifactId: number, maxBytes: number): Promise<Uint8Array> {
    const res = await this.call(() =>
      withTimeout(
        this.octokit.rest.actions.downloadArtifact({
          owner: repo.owner,
          repo: repo.name,
          artifact_id: artifactId,
          archive_format: 'zip',
        }),
        TIMEOUT,
      ),
    );
    const declared = Number((res.headers as Record<string, unknown>)['content-length']);
    const data: unknown = res.data;
    if (!(data instanceof ArrayBuffer)) {
      throw new ExternalServiceError(`artifact ${artifactId} could not be downloaded`);
    }
    if ((Number.isFinite(declared) && declared > maxBytes) || data.byteLength > maxBytes) {
      throw new ExternalServiceError(`artifact ${artifactId} is larger than ${maxBytes} bytes`);
    }
    return new Uint8Array(data);
  }

  async getIssue(repo: RepoRef, n: number): Promise<IssueMeta> {
    const res = await this.call(() =>
      withTimeout(
        this.octokit.rest.issues.get({ owner: repo.owner, repo: repo.name, issue_number: n }),
        TIMEOUT,
      ),
    );
    return {
      number: res.data.number,
      title: res.data.title,
      body: res.data.body,
      state: res.data.state,
    };
  }

  async getClosingIssues(repo: RepoRef, n: number): Promise<LinkedRef[]> {
    interface ClosingNode {
      number?: number;
      repository?: { name?: string; owner?: { login?: string } };
    }
    interface ClosingResponse {
      repository?: {
        pullRequest?: { closingIssuesReferences?: { nodes?: (ClosingNode | null)[] } };
      };
    }
    const res = await this.call(() =>
      withTimeout(
        this.octokit.graphql<ClosingResponse>(
          `query($owner: String!, $name: String!, $number: Int!) {
            repository(owner: $owner, name: $name) {
              pullRequest(number: $number) {
                closingIssuesReferences(first: 10) {
                  nodes { number repository { name owner { login } } }
                }
              }
            }
          }`,
          { owner: repo.owner, name: repo.name, number: n },
        ),
        TIMEOUT,
      ),
    );
    const nodes = res.repository?.pullRequest?.closingIssuesReferences?.nodes ?? [];
    return nodes.flatMap((node) => {
      const owner = node?.repository?.owner?.login;
      const name = node?.repository?.name;
      const number = node?.number;
      return owner && name && typeof number === 'number' ? [{ owner, repo: name, number }] : [];
    });
  }

  async getContent(repo: RepoRef, ref: string, path: string): Promise<string> {
    const { owner, name } = repo;
    const safePath = contentPath(owner, name, ref, path);
    const res = await this.call(() =>
      withTimeout(
        // `{+path}` keeps the slashes of a nested path (rest.repos.getContent escapes them).
        this.octokit.request('GET /repos/{owner}/{repo}/contents/{+path}', {
          owner,
          repo: name,
          path: safePath,
          ref,
          headers: { accept: 'application/vnd.github.raw+json' },
        }),
        TIMEOUT,
      ),
    );
    const data: unknown = res.data;
    if (typeof data !== 'string') {
      throw new ExternalServiceError(`${path} is not a file`);
    }
    if (Buffer.byteLength(data, 'utf8') > CONTENT_MAX_BYTES) {
      throw new ExternalServiceError(`${path} is larger than 1 MB`);
    }
    return data;
  }

  async getGist(id: string): Promise<GistContent> {
    const res = await this.call(() =>
      withTimeout(this.octokit.rest.gists.get({ gist_id: id }), TIMEOUT),
    );
    const files = Object.values(res.data.files ?? {}).flatMap((f) =>
      f ? [{ filename: f.filename ?? '', content: f.content ?? '', truncated: Boolean(f.truncated) }] : [],
    );
    return { files };
  }

  async currentLogin(): Promise<string> {
    const res = await this.call(() =>
      withTimeout(this.octokit.rest.users.getAuthenticated(), TIMEOUT),
    );
    return res.data.login;
  }

  async listMergedPullsTouching(
    repo: RepoRef,
    paths: string[],
    opts: ListMergedPullsOptions = {},
  ): Promise<MergedPullSummary[]> {
    const queried = paths.slice(0, HISTORY_MAX_PATHS);
    const commitLists = await Promise.all(
      queried.map((path) =>
        this.call(() =>
          withTimeout(
            this.octokit.rest.repos.listCommits({
              owner: repo.owner,
              repo: repo.name,
              path,
              per_page: HISTORY_COMMITS_PER_PATH,
              ...(opts.before ? { until: opts.before } : {}),
            }),
            TIMEOUT,
          ),
        ),
      ),
    );

    // sha -> the queried paths whose history contains it (first 15 unique shas).
    const pathsBySha = new Map<string, string[]>();
    commitLists.forEach((res, i) => {
      for (const c of res.data) {
        const known = pathsBySha.get(c.sha);
        if (known) known.push(queried[i]!);
        else if (pathsBySha.size < HISTORY_MAX_SHAS) pathsBySha.set(c.sha, [queried[i]!]);
      }
    });

    const shas = [...pathsBySha.keys()];
    const prLists = await Promise.all(
      shas.map((sha) =>
        this.call(() =>
          withTimeout(
            this.octokit.rest.repos.listPullRequestsAssociatedWithCommit({
              owner: repo.owner,
              repo: repo.name,
              commit_sha: sha,
            }),
            TIMEOUT,
          ),
        ),
      ),
    );

    const byNumber = new Map<number, MergedPullSummary>();
    prLists.forEach((res, i) => {
      for (const pr of res.data) {
        if (!pr.merged_at || pr.number === opts.excludeNumber) continue;
        // Compare instants, not strings: GitHub sends `…Z`, callers pass `toISOString()` (`….000Z`).
        if (opts.before && Date.parse(pr.merged_at) >= Date.parse(opts.before)) continue;
        const entry = byNumber.get(pr.number) ?? {
          number: pr.number,
          title: pr.title,
          author: pr.user?.login ?? 'unknown',
          mergedAt: pr.merged_at,
          filesOverlap: [],
        };
        for (const p of pathsBySha.get(shas[i]!) ?? []) {
          if (!entry.filesOverlap.includes(p)) entry.filesOverlap.push(p);
        }
        byNumber.set(pr.number, entry);
      }
    });

    return [...byNumber.values()]
      .sort((a, b) => Date.parse(b.mergedAt) - Date.parse(a.mergedAt) || b.number - a.number)
      .slice(0, opts.limit ?? HISTORY_DEFAULT_LIMIT);
  }
}

const GH_OWNER = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const GH_REPO = /^[A-Za-z0-9._-]{1,100}$/;

/**
 * Validates the parts that reach the token-bearing contents URL and returns the
 * path with each segment URL-encoded. Throws ValidationError before any request.
 */
function contentPath(owner: string, repo: string, ref: string, path: string): string {
  if (!GH_OWNER.test(owner)) throw new ValidationError('Invalid repository owner');
  if (!GH_REPO.test(repo) || repo === '.' || repo === '..') throw new ValidationError('Invalid repository name');
  // eslint-disable-next-line no-control-regex
  if (ref === '' || /[\s\u0000-\u001f\u007f]/.test(ref) || ref.includes('..')) throw new ValidationError('Invalid ref');
  if (path === '' || path.includes('\0') || path.startsWith('/') || path.startsWith('-')) {
    throw new ValidationError('Invalid path');
  }
  if (/[?#%\\]/.test(path)) throw new ValidationError('Invalid path');
  const normalised = posix.normalize(path);
  if (normalised !== path || normalised === '.' || normalised.startsWith('..')) throw new ValidationError('Invalid path');
  const segments = path.split('/');
  if (segments.some((s) => s === '' || s === '.' || s === '..')) throw new ValidationError('Invalid path');
  return segments.map(encodeURIComponent).join('/');
}
