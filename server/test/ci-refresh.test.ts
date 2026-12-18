import { describe, it, expect } from 'vitest';
import type { CiInstallation, RepoRef, RunArtifactSummary, WorkflowRunSummary } from '@devdigest/shared';
import { MockGitHubClient } from '../src/adapters/mocks.js';
import { ExternalServiceError } from '../src/platform/errors.js';
import { CiIngestService } from '../src/modules/ci/ingest-service.js';
import { RESULT_ARTIFACT_NAME, RESULT_FILE, WORKFLOW_FILE } from '../src/modules/ci/domain.js';
import { writeZip } from '../src/modules/ci/zip.js';
import { FakeCiStore } from './helpers/ci.js';

/** T10 (specs/export-to-ci.plan.md) — AC-79..91 (refresh orchestration). */

const SHA = 'a'.repeat(40);
const AGENT = 'Security Reviewer';

const install = (repo: string, id = `i-${repo}`): { installation: CiInstallation; agentName: string } => ({
  agentName: AGENT,
  installation: {
    id,
    agent_id: 'a1',
    repo,
    target_type: 'gha',
    installed_at: '2026-01-01T00:00:00.000Z',
    repo_github_id: 4242,
  },
});

const run = (over: Partial<WorkflowRunSummary> = {}): WorkflowRunSummary => ({
  id: 9001,
  headSha: SHA,
  conclusion: 'success',
  htmlUrl: 'https://github.com/acme/widgets/actions/runs/9001',
  prNumbers: [17],
  repositoryFullName: 'acme/widgets',
  startedAt: '2026-12-18T10:00:00Z',
  ...over,
});

const result = (over: Record<string, unknown> = {}) => ({
  findings_count: 3,
  critical: 1,
  warning: 1,
  suggestion: 1,
  cost_usd: 0.01,
  duration_ms: 1000,
  agent: AGENT,
  version: '1',
  pr_number: 17,
  repository: 'acme/widgets',
  repository_id: 4242,
  run_id: 9001,
  head_sha: SHA,
  ...over,
});

const zipOf = (body: unknown) =>
  writeZip([{ path: RESULT_FILE, contents: JSON.stringify(body) }]);

const art = (id: number, over: Partial<RunArtifactSummary> = {}): RunArtifactSummary => ({
  id,
  name: RESULT_ARTIFACT_NAME,
  sizeInBytes: 100,
  expired: false,
  ...over,
});

/** GitHub mock with per-repo run listings / failures and an artifact-listing counter. */
class RefreshGitHub extends MockGitHubClient {
  runsByRepo: Record<string, WorkflowRunSummary[]> = {};
  errorsByRepo: Record<string, Error> = {};
  artifactListCalls: number[] = [];
  override async listWorkflowRuns(repo: RepoRef, workflowFile: string, opts: Parameters<MockGitHubClient['listWorkflowRuns']>[2]) {
    await super.listWorkflowRuns(repo, workflowFile, opts);
    const key = `${repo.owner}/${repo.name}`;
    const err = this.errorsByRepo[key];
    if (err) throw err;
    return this.runsByRepo[key] ?? [];
  }
  override async listRunArtifacts(repo: RepoRef, runId: number) {
    this.artifactListCalls.push(runId);
    return super.listRunArtifacts(repo, runId);
  }
}

function setup(github: RefreshGitHub, pull?: { id: string }) {
  const store = new FakeCiStore();
  const warnings: unknown[] = [];
  const svc = new CiIngestService({
    store,
    github: async () => github,
    repos: { findByFullName: async () => (pull ? ({ id: 'repo-1' } as never) : undefined) },
    pulls: { findByNumber: async () => (pull ? ({ id: pull.id } as never) : null) },
    now: () => new Date('2026-12-18T12:00:00Z'),
    log: { warn: (o) => void warnings.push(o) },
  });
  return { store, svc, warnings };
}

describe('CiIngestService.refresh', () => {
  it('ingests a verified run into ci_runs + agent_run, linking the PR row when known (AC-79, 87)', async () => {
    const g = new RefreshGitHub({ artifacts: { 9001: [art(77)] }, artifactZips: { 77: zipOf(result()) } });
    g.runsByRepo['acme/widgets'] = [run()];
    const { store, svc } = setup(g, { id: 'pr-row' });
    store.installations = [install('acme/widgets')];

    const out = await svc.refresh('w');

    expect(out).toEqual({ ingested: 1, known: 0, rejected: [], failed: [] });
    expect(g.workflowRunCalls[0]).toMatchObject({
      workflowFile: WORKFLOW_FILE,
      opts: { event: 'pull_request', status: 'completed' },
    });
    const rec = store.recorded[0]!;
    expect(rec.run).toMatchObject({ github_run_id: 9001, verdict: 'passed', ciInstallationId: 'i-acme/widgets' });
    expect(rec.agentRun).toMatchObject({ prId: 'pr-row', status: 'done', error: null, agentId: 'a1' });
    expect(store.lastIngested).toEqual(['i-acme/widgets']);
  });

  it('writes a null pr link when the PR is not imported, and a failed run as status failed (AC-90)', async () => {
    const g = new RefreshGitHub();
    g.runsByRepo['acme/widgets'] = [run({ conclusion: 'failure' })];
    const { store, svc } = setup(g);
    store.installations = [install('acme/widgets')];

    const out = await svc.refresh('w');

    expect(out.ingested).toBe(1);
    expect(store.recorded[0]!.agentRun).toMatchObject({ prId: null, status: 'failed' });
    expect(store.recorded[0]!.agentRun.error).toBeTruthy();
  });

  it('never downloads or even lists artifacts of already known runs', async () => {
    const g = new RefreshGitHub({ artifacts: { 9001: [art(77)] }, artifactZips: { 77: zipOf(result()) } });
    g.runsByRepo['acme/widgets'] = [run()];
    const { store, svc } = setup(g);
    store.installations = [install('acme/widgets')];
    store.known.add(9001);

    const out = await svc.refresh('w');

    expect(out).toEqual({ ingested: 0, known: 1, rejected: [], failed: [] });
    expect(g.downloads).toHaveLength(0);
    expect(g.artifactListCalls).toHaveLength(0);
    expect(store.recorded).toHaveLength(0);
  });

  it('a rejected run is not written and is counted with its reason (AC-81..86)', async () => {
    const g = new RefreshGitHub({
      artifacts: { 9001: [art(77)] },
      artifactZips: { 77: zipOf(result({ repository: 'evil/repo' })) },
    });
    g.runsByRepo['acme/widgets'] = [run()];
    const { store, svc } = setup(g);
    store.installations = [install('acme/widgets')];

    const out = await svc.refresh('w');

    expect(out.ingested).toBe(0);
    expect(out.rejected).toEqual([
      { repo: 'acme/widgets', github_run_id: 9001, reason: 'repository_mismatch' },
    ]);
    expect(store.recorded).toHaveLength(0);
  });

  it('expired or oversized artifacts are rejected as invalid_artifact without downloading', async () => {
    const g = new RefreshGitHub({
      artifacts: { 9001: [art(77, { expired: true })], 9002: [art(78, { sizeInBytes: 5 * 1024 * 1024 })] },
    });
    g.runsByRepo['acme/widgets'] = [run(), run({ id: 9002 })];
    const { store, svc } = setup(g);
    store.installations = [install('acme/widgets')];

    const out = await svc.refresh('w');

    expect(out.rejected.map((r) => r.reason)).toEqual(['invalid_artifact', 'invalid_artifact']);
    expect(g.downloads).toHaveLength(0);
    expect(store.recorded).toHaveLength(0);
  });

  it('ignored conclusions make no artifact call and record nothing (AC-79)', async () => {
    const g = new RefreshGitHub({ artifacts: { 1: [art(77)] }, artifactZips: { 77: zipOf(result()) } });
    g.runsByRepo['acme/widgets'] = ['cancelled', 'skipped', 'timed_out', null].map((c, i) =>
      run({ id: i + 1, conclusion: c }),
    );
    const { store, svc } = setup(g);
    store.installations = [install('acme/widgets')];

    const out = await svc.refresh('w');

    expect(out).toEqual({ ingested: 0, known: 0, rejected: [], failed: [] });
    expect(g.artifactListCalls).toHaveLength(0);
    expect(g.downloads).toHaveLength(0);
    expect(store.recorded).toHaveLength(0);
  });

  it('a 404 on listWorkflowRuns counts as zero runs, not a failure', async () => {
    const g = new RefreshGitHub();
    g.errorsByRepo['acme/widgets'] = new ExternalServiceError('Not Found', { status: 404 });
    const { store, svc } = setup(g);
    store.installations = [install('acme/widgets')];

    const out = await svc.refresh('w');

    expect(out).toEqual({ ingested: 0, known: 0, rejected: [], failed: [] });
  });

  it('one failing installation does not stop the others; only app error messages are exposed', async () => {
    const g = new RefreshGitHub({ artifacts: { 9001: [art(77)] }, artifactZips: { 77: zipOf(result({ repository: 'acme/ok', repository_id: 4242 })) } });
    g.errorsByRepo['acme/bad'] = new ExternalServiceError('GitHub is down', { status: 502 });
    g.errorsByRepo['acme/crash'] = new Error('password=hunter2 in SQL params');
    g.runsByRepo['acme/ok'] = [run({ repositoryFullName: 'acme/ok', htmlUrl: 'https://github.com/acme/ok/actions/runs/9001' })];
    const { store, svc, warnings } = setup(g);
    store.installations = [install('acme/bad'), install('acme/crash'), install('acme/ok')];

    const out = await svc.refresh('w');

    expect(out.ingested).toBe(1);
    expect(out.failed).toEqual([
      { repo: 'acme/bad', message: 'GitHub is down' },
      { repo: 'acme/crash', message: 'Unexpected error while refreshing' },
    ]);
    expect(JSON.stringify(out)).not.toContain('hunter2');
    expect(warnings).toHaveLength(1);
    expect(store.lastIngested).toEqual(['i-acme/ok']);
  });
});
