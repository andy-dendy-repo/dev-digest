import type {
  CiRefreshResult,
  CiRun,
  GitHubClient,
  RepoRef,
  WorkflowRunSummary,
} from '@devdigest/shared';
import { AppError } from '../../platform/errors.js';
import type { PullsPort } from '../pulls/ports.js';
import type { ReposPort } from '../repos/ports.js';
import {
  MAX_ARTIFACT_ARCHIVE_BYTES,
  MAX_ARTIFACT_ENTRY_BYTES,
  REFRESH_RUNS_PER_PAGE,
  RESULT_ARTIFACT_NAME,
  RESULT_FILE,
  RUNS_PAGE_SIZE,
  WORKFLOW_FILE,
} from './domain.js';
import { classifyRun, isRecordableConclusion, type ArtifactOutcome } from './ingest.js';
import type { CiLogger, CiStore, InstallationWithAgent } from './ports.js';
import { readSingleEntry } from './zip.js';

export interface CiIngestDeps {
  store: CiStore;
  github: () => Promise<GitHubClient>;
  repos: Pick<ReposPort, 'findByFullName'>;
  pulls: Pick<PullsPort, 'findByNumber'>;
  now?: () => Date;
  log?: CiLogger;
}

function statusOf(err: unknown): number | undefined {
  if (!(err instanceof AppError)) return undefined;
  const details = err.details as { status?: unknown } | undefined;
  return typeof details?.status === 'number' ? details.status : undefined;
}

/** Pulls verified workflow results back from GitHub Actions into `ci_runs` / `agent_runs`. */
export class CiIngestService {
  constructor(private deps: CiIngestDeps) {}

  async listRuns(workspaceId: string): Promise<CiRun[]> {
    return this.deps.store.listRuns(workspaceId, RUNS_PAGE_SIZE);
  }

  async refresh(workspaceId: string, agentId?: string): Promise<CiRefreshResult> {
    const result: CiRefreshResult = { ingested: 0, known: 0, rejected: [], failed: [] };
    const installs = await this.deps.store.listInstallations(workspaceId, agentId);
    for (const install of installs) {
      try {
        await this.refreshInstallation(workspaceId, install, result);
        await this.deps.store.setLastIngested(install.installation.id, (this.deps.now ?? (() => new Date()))());
      } catch (err) {
        if (!(err instanceof AppError)) {
          this.deps.log?.warn({ err, repo: install.installation.repo }, 'ci refresh failed');
        }
        // Only AppError messages are shown: other errors (e.g. database) may carry SQL parameters.
        const message = err instanceof AppError ? err.message : 'Unexpected error while refreshing';
        result.failed.push({ repo: install.installation.repo, message });
      }
    }
    return result;
  }

  private async refreshInstallation(
    workspaceId: string,
    { installation, agentName }: InstallationWithAgent,
    result: CiRefreshResult,
  ): Promise<void> {
    const [owner = '', name = ''] = installation.repo.split('/');
    const ref: RepoRef = { owner, name };
    const gh = await this.deps.github();

    let runs: WorkflowRunSummary[];
    try {
      runs = await gh.listWorkflowRuns(ref, WORKFLOW_FILE, {
        event: 'pull_request',
        status: 'completed',
        perPage: REFRESH_RUNS_PER_PAGE,
      });
    } catch (err) {
      // The workflow is not on the default branch yet: nothing to ingest.
      if (statusOf(err) === 404) return;
      throw err;
    }

    const known = await this.deps.store.knownRunIds(runs.map((r) => r.id));
    for (const run of runs) {
      if (known.has(run.id)) {
        result.known++;
        continue;
      }
      if (!isRecordableConclusion(run.conclusion)) continue;

      const outcome = await this.readArtifact(gh, ref, run);
      const verdict = classifyRun(run, outcome, installation, agentName);
      if (verdict.kind === 'ignore') continue;
      if (verdict.kind === 'reject') {
        result.rejected.push({ repo: installation.repo, github_run_id: run.id, reason: verdict.reason });
        continue;
      }

      const { draft } = verdict;
      const repo = await this.deps.repos.findByFullName(workspaceId, draft.repo);
      const pull = repo ? await this.deps.pulls.findByNumber(workspaceId, repo.id, draft.pr_number) : null;
      const outcomeOfRecord = await this.deps.store.recordRun(
        {
          ...draft,
          workspaceId,
          ciInstallationId: installation.id,
          agentId: installation.agent_id,
          prUrl: `https://github.com/${draft.repo}/pull/${draft.pr_number}`,
        },
        {
          workspaceId,
          agentId: installation.agent_id,
          prId: pull?.id ?? null,
          status: draft.verdict === 'failed' ? 'failed' : 'done',
          ranAt: draft.ran_at,
          durationMs: draft.duration_ms,
          costUsd: draft.cost_usd,
          findingsCount: draft.findings_count,
          error: draft.verdict === 'failed' ? 'The CI workflow run failed' : null,
        },
      );
      if (outcomeOfRecord === 'inserted') result.ingested++;
      else result.known++;
    }
  }

  /** Downloads the matching artifact only when it is unexpired and within the size cap. */
  private async readArtifact(
    gh: GitHubClient,
    ref: RepoRef,
    run: WorkflowRunSummary,
  ): Promise<ArtifactOutcome> {
    const artifacts = await gh.listRunArtifacts(ref, run.id);
    const match = artifacts.find((a) => a.name === RESULT_ARTIFACT_NAME);
    if (!match) return { kind: 'none' };
    if (match.expired || match.sizeInBytes > MAX_ARTIFACT_ARCHIVE_BYTES) return { kind: 'unreadable' };

    const bytes = await gh.downloadArtifact(ref, match.id, MAX_ARTIFACT_ARCHIVE_BYTES);
    const entry = readSingleEntry(bytes, {
      maxArchive: MAX_ARTIFACT_ARCHIVE_BYTES,
      maxEntry: MAX_ARTIFACT_ENTRY_BYTES,
      name: RESULT_FILE,
    });
    return entry.ok ? { kind: 'entry', text: entry.text } : { kind: 'unreadable' };
  }
}
