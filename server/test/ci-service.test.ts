import { describe, it, expect } from 'vitest';
import type { Agent, CiExportInput, CiInstallation, RepoRef, RepositoryInfo } from '@devdigest/shared';
import { MockGitHubClient, MockRunnerBundleSource } from '../src/adapters/mocks.js';
import {
  ConfigError,
  ConflictError,
  ExternalServiceError,
  NotFoundError,
  ValidationError,
} from '../src/platform/errors.js';
import { CiService } from '../src/modules/ci/service.js';
import { CI_BRANCH, RUNNER_PATH, WORKFLOW_PATH } from '../src/modules/ci/domain.js';
import { FakeCiStore } from './helpers/ci.js';

/** T9 (specs/export-to-ci.plan.md) — AC-40..43, 45, 46, 48, 49, 50, 52, 58. */

const RUNNER = 'console.log("SECRET-RUNNER-BODY");\n';

const agent: Agent = {
  id: 'a1',
  name: 'Security Reviewer',
  description: 'd',
  provider: 'openrouter',
  model: 'deepseek/deepseek-v4-flash',
  system_prompt: 'You review code.',
  enabled: true,
  version: 1,
  strategy: 'single-pass',
  ci_fail_on: 'critical',
  repo_intel: true,
};

const input = (over: Partial<CiExportInput> = {}): CiExportInput => ({
  repo: 'acme/widgets',
  target: 'gha',
  action: 'open_pr',
  post_as: 'github_review',
  triggers: ['opened', 'synchronize'],
  base: 'main',
  ...over,
});

/** GitHub mock whose commit / repository lookups can be made to fail with a status. */
class FlakyGitHub extends MockGitHubClient {
  commitError: Error | null = null;
  repoErrors: Record<string, Error> = {};
  repoCalls = 0;
  override async commitFiles(repo: RepoRef, payload: Parameters<MockGitHubClient['commitFiles']>[1]) {
    if (this.commitError) throw this.commitError;
    return super.commitFiles(repo, payload);
  }
  override async getRepository(repo: RepoRef): Promise<RepositoryInfo> {
    this.repoCalls++;
    const err = this.repoErrors[`${repo.owner}/${repo.name}`];
    if (err) throw err;
    return super.getRepository(repo);
  }
}

function setup(opts: { agent?: Agent | undefined; bundle?: string | null } = {}) {
  const store = new FakeCiStore();
  const github = new FlakyGitHub({ repository: { id: 4242, defaultBranch: 'trunk' } });
  const a = 'agent' in opts ? opts.agent : agent;
  const service = new CiService({
    store,
    bundle: new MockRunnerBundleSource('bundle' in opts ? opts.bundle : RUNNER),
    github: async () => github,
    agents: { getById: async () => a },
    skills: { effectiveForAgent: async () => [] },
    repos: { findByFullName: async () => undefined },
  });
  return { store, github, service };
}

const status = (message: string, code: number) => new ExternalServiceError(message, { status: code });

describe('CiService — refusals', () => {
  it('refuses a repo where a different agent is installed, naming it, for preview and export (AC-49)', async () => {
    const { store, github, service } = setup();
    store.other = { agentName: 'Other Agent' };

    await expect(service.preview('w', 'a1', input())).rejects.toThrow(ConflictError);
    await expect(service.preview('w', 'a1', input())).rejects.toThrow(/Other Agent/);
    await expect(service.export('w', 'a1', input())).rejects.toThrow(/Other Agent/);
    expect(github.committed).toHaveLength(0);
    expect(store.upserts).toHaveLength(0);
  });

  it('refuses an unknown agent with NotFound', async () => {
    const { service } = setup({ agent: undefined });
    await expect(service.preview('w', 'nope', input())).rejects.toThrow(NotFoundError);
  });

  it('refuses a non-OpenRouter agent before touching GitHub (AC-52)', async () => {
    const { github, service } = setup({ agent: { ...agent, provider: 'openai' } });
    await expect(service.preview('w', 'a1', input())).rejects.toThrow(ValidationError);
    await expect(service.export('w', 'a1', input())).rejects.toThrow(/OpenRouter/);
    expect(github.repoCalls).toBe(0);
  });

  it('refuses when the runner bundle was never built, with the build hint (AC-58)', async () => {
    const { github, store, service } = setup({ bundle: null });
    for (const call of [
      () => service.preview('w', 'a1', input()),
      () => service.export('w', 'a1', input()),
      () => service.zip('w', 'a1', input()),
    ]) {
      await expect(call()).rejects.toThrow(ConfigError);
      await expect(call()).rejects.toThrow(/pnpm build/);
    }
    expect(github.committed).toHaveLength(0);
    expect(store.upserts).toHaveLength(0);
  });

  it('GitHub 403/404 on the repository → NotFound naming it; other errors pass through (AC-50)', async () => {
    for (const code of [403, 404]) {
      const { github, service } = setup();
      github.repoErrors['acme/widgets'] = status('boom', code);
      const err = await service.export('w', 'a1', input()).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(NotFoundError);
      expect((err as Error).message).toContain('acme/widgets');
    }
    const { github, service } = setup();
    github.repoErrors['acme/widgets'] = status('upstream down', 500);
    await expect(service.export('w', 'a1', input())).rejects.toThrow('upstream down');
  });
});

describe('CiService.export — open_pr', () => {
  it('commits only on devdigest/ci based on the default branch, opens a PR and records it (AC-40, 41, 43, 46)', async () => {
    const { store, github, service } = setup();
    const out = await service.export('w', 'a1', input({ base: 'main' }));

    expect(github.committed).toHaveLength(1);
    expect(github.committed[0]).toMatchObject({ branch: CI_BRANCH, base: 'trunk' });
    expect(github.committed[0]!.branch).toBe('devdigest/ci');
    expect(github.openedPrs).toHaveLength(1);
    expect(github.openedPrs[0]).toMatchObject({
      title: 'Add DevDigest CI review',
      head: CI_BRANCH,
      base: 'trunk',
    });
    expect(out.pr_url).toBe('https://github.com/mock/mock/pull/1');
    expect(store.upserts).toHaveLength(1);
    expect(store.upserts[0]).toMatchObject({
      agentId: 'a1',
      repo: 'acme/widgets',
      repoGithubId: 4242,
      postAs: 'github_review',
      triggers: ['opened', 'synchronize'],
      prUrl: 'https://github.com/mock/mock/pull/1',
    });
  });

  it('reuses an already open PR instead of opening another (AC-42)', async () => {
    const { github, service } = setup();
    github.openedPrs.push({ title: 't', head: CI_BRANCH, base: 'trunk', body: 'b' });

    const out = await service.export('w', 'a1', input());

    expect(github.committed).toHaveLength(1);
    expect(github.openedPrs).toHaveLength(1);
    expect(out.pr_url).toBe('https://github.com/mock/mock/pull/1');
  });

  it('commits the user edits, never the runner contents to the client (AC-40)', async () => {
    const { github, service } = setup();
    const preview = await service.preview('w', 'a1', input());
    const manifest = preview.files.find((f) => f.path === WORKFLOW_PATH)!;

    const out = await service.export(
      'w',
      'a1',
      input({ files: [{ path: manifest.path, contents: manifest.contents + '# edited\n' }] }),
    );

    const committed = github.committed[0]!.files;
    expect(committed.find((f) => f.path === manifest.path)!.contents).toContain('# edited');
    expect(committed.find((f) => f.path === RUNNER_PATH)!.contents).toBe(RUNNER);
    expect(out.files.find((f) => f.path === RUNNER_PATH)!.contents).toBe('');
    expect(preview.files.find((f) => f.path === RUNNER_PATH)!.contents).toBe('');
    expect(JSON.stringify(out)).not.toContain('SECRET-RUNNER-BODY');
  });

  it('keeps the stored slug of an existing installation (AC-55)', async () => {
    const { store, service } = setup();
    store.existing = {
      id: 'i1',
      agent_id: 'a1',
      repo: 'acme/widgets',
      target_type: 'gha',
      installed_at: '2026-01-01T00:00:00.000Z',
      agent_slug: 'first-slug',
    };
    const preview = await service.preview('w', 'a1', input());
    expect(preview.agent_slug).toBe('first-slug');
    await service.export('w', 'a1', input());
    expect(store.upserts[0]!.agentSlug).toBe('first-slug');
  });

  it.each([
    ['403', status('Forbidden', 403)],
    ['404', status('Not Found', 404)],
    ['422 mentioning workflow', status('Resource not accessible: workflow scope required', 422)],
  ])('GitHub %s on commit → the workflow-permission error; nothing recorded (AC-48)', async (_n, err) => {
    const { store, github, service } = setup();
    github.commitError = err;

    const thrown = await service.export('w', 'a1', input()).catch((e: unknown) => e);

    expect(thrown).toBeInstanceOf(ExternalServiceError);
    expect((thrown as Error).message).toMatch(/permission to write workflow files/);
    expect((thrown as Error).message).toContain('Workflows write');
    expect((thrown as Error).message).toContain('`workflow`');
    expect(github.openedPrs).toHaveLength(0);
    expect(store.upserts).toHaveLength(0);
  });

  it('other commit failures keep their own message (422 without "workflow", 500)', async () => {
    for (const err of [status('Reference already exists', 422), status('upstream down', 500)]) {
      const { github, service } = setup();
      github.commitError = err;
      await expect(service.export('w', 'a1', input())).rejects.toThrow(err.message);
    }
  });
});

describe('CiService.export — files / zip', () => {
  it('action "files" records the installation without GitHub writes or PR url (AC-46)', async () => {
    const { store, github, service } = setup();
    const out = await service.export('w', 'a1', input({ action: 'files' }));
    expect(out.pr_url).toBeNull();
    expect(github.committed).toHaveLength(0);
    expect(github.openedPrs).toHaveLength(0);
    expect(store.upserts[0]!.prUrl).toBeNull();
  });

  it('zip is named devdigest-ci-<repo>.zip, holds the runner, and records an installation (AC-45, 46)', async () => {
    const { store, github, service } = setup();
    const { bytes, filename } = await service.zip('w', 'a1', input());
    expect(filename).toBe('devdigest-ci-widgets.zip');
    expect(Buffer.from(bytes.subarray(0, 2)).toString()).toBe('PK');
    expect(Buffer.from(bytes).includes(Buffer.from(RUNNER_PATH))).toBe(true);
    expect(github.committed).toHaveLength(0);
    expect(store.upserts).toHaveLength(1);
    expect(store.upserts[0]!.prUrl).toBeNull();
  });
});

describe('CiService.update', () => {
  const install = (repo: string): { installation: CiInstallation; agentName: string } => ({
    agentName: agent.name,
    installation: {
      id: `i-${repo}`,
      agent_id: 'a1',
      repo,
      target_type: 'gha',
      installed_at: '2026-01-01T00:00:00.000Z',
      post_as: 'pr_comment',
      triggers: ['reopened'],
    },
  });

  it('continues after one installation fails and reports per repository', async () => {
    const { store, github, service } = setup();
    store.installations = [install('acme/broken'), install('acme/fine')];
    github.repoErrors['acme/broken'] = status('gone', 404);

    const results = await service.update('w', 'a1');

    expect(results).toHaveLength(2);
    expect(results[0]).toMatchObject({ repo: 'acme/broken', pr_url: null });
    expect(results[0]!.error).toContain('acme/broken');
    expect(results[1]).toEqual({
      repo: 'acme/fine',
      pr_url: 'https://github.com/mock/mock/pull/1',
      error: null,
    });
    // re-exports with the stored settings, on the CI branch only
    expect(store.upserts).toHaveLength(1);
    expect(store.upserts[0]).toMatchObject({ repo: 'acme/fine', postAs: 'pr_comment', triggers: ['reopened'] });
    expect(github.committed.map((c) => c.branch)).toEqual([CI_BRANCH]);
  });

  it('does not leak non-app errors', async () => {
    const { store, github, service } = setup();
    store.installations = [install('acme/broken')];
    github.repoErrors['acme/broken'] = new Error('password=hunter2 in SQL');
    const [r] = await service.update('w', 'a1');
    expect(r!.error).toBe('Unexpected error while updating');
  });

  it('unknown agent → NotFound', async () => {
    const { service } = setup({ agent: undefined });
    await expect(service.update('w', 'a1')).rejects.toThrow(NotFoundError);
  });
});
