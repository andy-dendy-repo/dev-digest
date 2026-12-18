import { CiResultArtifact } from '@devdigest/shared';
import type { CiRejectReason, WorkflowRunSummary } from '@devdigest/shared';
import type { CiRunDraft } from './domain.js';

/** Pure verification of one workflow run against its artifact (no I/O). */

/** What reading the run's `devdigest-result` artifact produced. */
export type ArtifactOutcome =
  | { kind: 'none' }
  | { kind: 'unreadable' }
  | { kind: 'entry'; text: string };

export interface InstallationIdentity {
  /** `owner/name` stored at install time. */
  repo: string;
  repo_github_id?: number | null | undefined;
}

export type ClassifyResult =
  | { kind: 'ignore' }
  | { kind: 'reject'; reason: CiRejectReason }
  | { kind: 'record'; draft: CiRunDraft };

type RunFacts = Pick<
  WorkflowRunSummary,
  'id' | 'headSha' | 'conclusion' | 'htmlUrl' | 'prNumbers' | 'repositoryFullName' | 'startedAt'
>;

/** Only `success` and `failure` are recorded; every other conclusion is ignored. */
export function isRecordableConclusion(conclusion: string | null): conclusion is 'success' | 'failure' {
  return conclusion === 'success' || conclusion === 'failure';
}

const reject = (reason: CiRejectReason): ClassifyResult => ({ kind: 'reject', reason });

function baseDraft(run: RunFacts, prNumber: number): Omit<CiRunDraft, 'verdict'> {
  return {
    repo: run.repositoryFullName,
    pr_number: prNumber,
    head_sha: run.headSha,
    github_run_id: run.id,
    github_url: run.htmlUrl,
    findings_count: null,
    critical: null,
    warning: null,
    suggestion: null,
    cost_usd: null,
    duration_ms: null,
    ran_at: run.startedAt,
  };
}

export function classifyRun(
  run: RunFacts,
  outcome: ArtifactOutcome,
  installation: InstallationIdentity,
  agentName: string,
): ClassifyResult {
  const conclusion = run.conclusion;
  if (!isRecordableConclusion(conclusion)) return { kind: 'ignore' };

  const firstPr = run.prNumbers[0];

  if (outcome.kind === 'none') {
    if (conclusion === 'success') return reject('invalid_artifact');
    if (firstPr === undefined) return reject('pr_mismatch');
    return { kind: 'record', draft: { ...baseDraft(run, firstPr), verdict: 'failed' } };
  }
  if (outcome.kind === 'unreadable') return reject('invalid_artifact');

  let json: unknown;
  try {
    json = JSON.parse(outcome.text);
  } catch {
    return reject('invalid_artifact');
  }
  const parsed = CiResultArtifact.safeParse(json);
  if (!parsed.success) return reject('invalid_artifact');
  const a = parsed.data;

  if (
    a.repository === undefined ||
    a.repository_id === undefined ||
    a.head_sha === undefined ||
    a.run_id === undefined
  ) {
    return reject('missing_identity');
  }
  if (
    a.repository.toLowerCase() !== installation.repo.toLowerCase() ||
    a.repository_id !== installation.repo_github_id
  ) {
    return reject('repository_mismatch');
  }
  if (firstPr === undefined || a.pr_number !== firstPr) return reject('pr_mismatch');
  if (a.head_sha !== run.headSha || a.run_id !== run.id) return reject('run_mismatch');
  if (a.agent !== agentName) return reject('agent_mismatch');

  return {
    kind: 'record',
    draft: {
      ...baseDraft(run, firstPr),
      verdict: conclusion === 'success' ? 'passed' : 'changes_requested',
      findings_count: a.findings_count,
      critical: a.critical ?? null,
      warning: a.warning ?? null,
      suggestion: a.suggestion ?? null,
      cost_usd: a.cost_usd,
      duration_ms: a.duration_ms ?? null,
    },
  };
}
