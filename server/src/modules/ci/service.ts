import type {
  Agent,
  AgentCiOverview,
  CiExport,
  CiExportInput,
  CiFile,
  CiInstallation,
  CiPreview,
  CiUpdateResult,
  GitHubClient,
  RepoRef,
  RepositoryInfo,
} from '@devdigest/shared';
import {
  AppError,
  ConfigError,
  ConflictError,
  ExternalServiceError,
  NotFoundError,
  ValidationError,
} from '../../platform/errors.js';
import type { AgentsPort } from '../agents/ports.js';
import type { SkillsPort } from '../skills/ports.js';
import type { ReposPort } from '../repos/ports.js';
import {
  CI_BRANCH,
  COMMIT_MESSAGE,
  PR_BODY,
  PR_TITLE,
  RUNNER_PATH,
  WORKFLOW_VERSION,
  type CiLearning,
} from './domain.js';
import { applyEdits, buildBundle, slugify } from './generate.js';
import type { CiStore, RunnerBundleSource } from './ports.js';
import { writeZip } from './zip.js';

export interface CiServiceDeps {
  store: CiStore;
  bundle: RunnerBundleSource;
  /** Lazy: a GitHub token is only required once a call needs it. */
  github: () => Promise<GitHubClient>;
  agents: Pick<AgentsPort, 'getById'>;
  skills: Pick<SkillsPort, 'effectiveForAgent'>;
  repos: Pick<ReposPort, 'findByFullName'>;
}

/** The files and facts every export action starts from. */
interface Prepared {
  agent: Agent;
  gh: GitHubClient;
  ref: RepoRef;
  info: RepositoryInfo;
  existing: CiInstallation | null;
  slug: string;
  /** Generated files with the real runner contents. */
  files: CiFile[];
}

const WORKFLOW_PERMISSION_ERROR =
  'GitHub refused to write the workflow files. The token needs permission to write workflow files ' +
  '(fine-grained: Contents and Workflows write; classic: `repo` and `workflow` scopes).';

function statusOf(err: unknown): number | undefined {
  if (!(err instanceof AppError)) return undefined;
  const details = err.details as { status?: unknown } | undefined;
  return typeof details?.status === 'number' ? details.status : undefined;
}

/** AC-48: a rejected commit that means "the token cannot write workflows". */
function isWorkflowPermissionError(err: unknown): boolean {
  const status = statusOf(err);
  if (status === 403 || status === 404) return true;
  return status === 422 && err instanceof Error && err.message.toLowerCase().includes('workflow');
}

/** The runner is shipped by its path only; its contents never go to the client. */
function forClient(files: CiFile[]): CiFile[] {
  return files.map((f) => (f.path === RUNNER_PATH ? { ...f, contents: '' } : f));
}

/** Export-to-CI use cases: preview, install (PR or zip), update, overview. */
export class CiService {
  constructor(private deps: CiServiceDeps) {}

  async preview(workspaceId: string, agentId: string, input: CiExportInput): Promise<CiPreview> {
    const p = await this.prepare(workspaceId, agentId, input);
    let secretStatus: 'set' | 'not_set' | 'unknown';
    try {
      secretStatus = await p.gh.actionsSecretStatus(p.ref, 'OPENROUTER_API_KEY');
    } catch {
      secretStatus = 'unknown';
    }
    return {
      files: forClient(p.files),
      agent_slug: p.slug,
      fail_on: p.agent.ci_fail_on,
      secrets: [
        { name: 'OPENROUTER_API_KEY', status: secretStatus },
        { name: 'GITHUB_TOKEN', status: 'auto' },
      ],
      workflow_version: WORKFLOW_VERSION,
    };
  }

  async export(workspaceId: string, agentId: string, input: CiExportInput): Promise<CiExport> {
    const p = await this.prepare(workspaceId, agentId, input);
    const files = input.files ? applyEdits(p.files, input.files) : p.files;

    let prUrl: string | null = null;
    if (input.action === 'open_pr') {
      prUrl = await this.openPr(p, files);
    }
    const installation = await this.record(p, input, prUrl);
    return { installation, files: forClient(files), pr_url: prUrl };
  }

  async zip(
    workspaceId: string,
    agentId: string,
    input: CiExportInput,
  ): Promise<{ bytes: Uint8Array; filename: string }> {
    const p = await this.prepare(workspaceId, agentId, input);
    const files = input.files ? applyEdits(p.files, input.files) : p.files;
    const bytes = writeZip(files.map((f) => ({ path: f.path, contents: f.contents })));
    await this.record(p, input, null);
    return { bytes, filename: `devdigest-ci-${p.ref.name}.zip` };
  }

  /** Re-export the agent to each of its installations; a failure is reported per repository. */
  async update(workspaceId: string, agentId: string): Promise<CiUpdateResult> {
    await this.requireAgent(workspaceId, agentId);
    const installs = await this.deps.store.listInstallations(workspaceId, agentId);
    const results: CiUpdateResult = [];
    for (const { installation } of installs) {
      try {
        const out = await this.export(workspaceId, agentId, {
          repo: installation.repo,
          target: installation.target_type,
          action: 'open_pr',
          post_as: installation.post_as ?? 'github_review',
          triggers: installation.triggers?.length ? installation.triggers : ['opened', 'synchronize'],
          base: 'main',
        });
        results.push({ repo: installation.repo, pr_url: out.pr_url, error: null });
      } catch (err) {
        const message = err instanceof AppError ? err.message : 'Unexpected error while updating';
        results.push({ repo: installation.repo, pr_url: null, error: message });
      }
    }
    return results;
  }

  async overview(workspaceId: string, agentId: string): Promise<AgentCiOverview> {
    await this.requireAgent(workspaceId, agentId);
    return this.deps.store.overview(workspaceId, agentId);
  }

  private async requireAgent(workspaceId: string, agentId: string): Promise<Agent> {
    const agent = await this.deps.agents.getById(workspaceId, agentId);
    if (!agent) throw new NotFoundError('Agent not found');
    return agent;
  }

  private async prepare(workspaceId: string, agentId: string, input: CiExportInput): Promise<Prepared> {
    const agent = await this.requireAgent(workspaceId, agentId);
    if (agent.provider !== 'openrouter') {
      throw new ValidationError('CI agents must use an OpenRouter model');
    }

    const [owner = '', name = ''] = input.repo.split('/');
    const ref: RepoRef = { owner, name };
    const gh = await this.deps.github();
    let info: RepositoryInfo;
    try {
      info = await gh.getRepository(ref);
    } catch (err) {
      const status = statusOf(err);
      if (status === 403 || status === 404) {
        throw new NotFoundError(`Repository "${input.repo}" does not exist or the token cannot read it`);
      }
      throw err;
    }

    const other = await this.deps.store.installationOfOtherAgent(workspaceId, info.id, agent.id);
    if (other) {
      throw new ConflictError(`Agent "${other.agentName}" is already installed in ${info.fullName}`);
    }

    const runnerBundle = await this.deps.bundle.read();
    if (runnerBundle === null) {
      throw new ConfigError('The agent runner is not built; run `pnpm build` in agent-runner/ first');
    }

    const existing = await this.deps.store.findInstallation(agent.id, info.id);
    const slug = existing?.agent_slug ?? slugify(agent.name);

    const repo = await this.deps.repos.findByFullName(workspaceId, info.fullName);
    const learnings: CiLearning[] = repo ? await this.deps.store.repoLearnings(workspaceId, repo.id) : [];
    const skills = await this.deps.skills.effectiveForAgent(agent.id);

    const files = buildBundle({
      agent,
      skills,
      learnings,
      agentSlug: slug,
      triggers: input.triggers,
      postAs: input.post_as,
      runnerBundle,
    });
    return { agent, gh, ref, info, existing, slug, files };
  }

  /** Commit on `devdigest/ci`, then reuse the open PR or open one. Returns the PR URL. */
  private async openPr(p: Prepared, files: CiFile[]): Promise<string> {
    try {
      await p.gh.commitFiles(p.ref, {
        branch: CI_BRANCH,
        base: p.info.defaultBranch,
        message: COMMIT_MESSAGE,
        files: files.map((f) => ({ path: f.path, contents: f.contents })),
      });
    } catch (err) {
      if (isWorkflowPermissionError(err)) throw new ExternalServiceError(WORKFLOW_PERMISSION_ERROR);
      throw err;
    }
    const open = await p.gh.findOpenPr(p.ref, CI_BRANCH);
    if (open) return open.url;
    const created = await p.gh.openPullRequest(p.ref, {
      title: PR_TITLE,
      head: CI_BRANCH,
      base: p.info.defaultBranch,
      body: PR_BODY,
    });
    return created.url;
  }

  private record(p: Prepared, input: CiExportInput, prUrl: string | null): Promise<CiInstallation> {
    return this.deps.store.upsertInstallation({
      agentId: p.agent.id,
      repo: p.info.fullName,
      repoGithubId: p.info.id,
      targetType: input.target,
      agentSlug: p.slug,
      postAs: input.post_as,
      triggers: input.triggers,
      workflowVersion: WORKFLOW_VERSION,
      prUrl,
    });
  }
}
