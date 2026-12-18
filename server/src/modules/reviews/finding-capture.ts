import type { EvalCaseFromFindingResponse, LearnFindingResponse } from '@devdigest/shared';
import { AppError, NotFoundError } from '../../platform/errors.js';
import { hunkForLine } from './diff-hunk.js';
import type { AgentsReadPort, DiffSource, FindingCapturePort, PullLookupPort } from './ports.js';

/**
 * Turn a finding into a learning (memory) or an agent eval case. Both are
 * idempotent per finding: a second call returns the stored record with
 * `created: false`. No model call.
 */

const SOURCE = 'multi-agent-review';

/** A finding of another workspace is indistinguishable from a missing one. */
async function ownedSource(ports: Pick<FindingCapturePort, 'findingSource'>, workspaceId: string, findingId: string) {
  const source = await ports.findingSource(findingId);
  if (!source || source.workspaceId !== workspaceId) throw new NotFoundError('Finding not found');
  return source;
}

export async function learnFromFinding(
  ports: Pick<FindingCapturePort, 'findingSource' | 'findLearning' | 'insertLearning'>,
  workspaceId: string,
  findingId: string,
): Promise<LearnFindingResponse> {
  const source = await ownedSource(ports, workspaceId, findingId);
  const existing = await ports.findLearning(workspaceId, findingId);
  if (existing) return { memory_id: existing.id, created: false };

  const { finding } = source;
  const created = await ports.insertLearning({
    workspaceId,
    repoId: source.repoId,
    content: `${finding.title}\n\n${finding.rationale}`,
    sources: [
      {
        context: SOURCE,
        pr: source.prNumber,
        finding_id: finding.id,
        run_id: source.runId,
        agent_id: source.agentId,
        pr_id: source.prId,
      },
    ],
  });
  return { memory_id: created.id, created: true };
}

export interface EvalCaseDeps {
  capture: Pick<FindingCapturePort, 'findingSource' | 'findEvalCase' | 'insertEvalCase'>;
  agents: Pick<AgentsReadPort, 'getById'>;
  pulls: Pick<PullLookupPort, 'getPull' | 'getRepo'>;
  diffs: DiffSource;
}

/** Check order: workspace, existing record, agent, diff, hunk. */
export async function evalCaseFromFinding(
  deps: EvalCaseDeps,
  workspaceId: string,
  findingId: string,
): Promise<EvalCaseFromFindingResponse> {
  const source = await ownedSource(deps.capture, workspaceId, findingId);
  const existing = await deps.capture.findEvalCase(workspaceId, findingId);
  if (existing) return { eval_case_id: existing.id, created: false };

  const agent = source.agentId ? await deps.agents.getById(workspaceId, source.agentId) : undefined;
  if (!agent) throw new AppError('agent_missing', 'The agent that raised this finding no longer exists', 422);

  const { finding } = source;
  const hunk = await diffHunk(deps, workspaceId, source.prId, finding.file, finding.start_line);
  if (!hunk) throw diffUnavailable();

  const created = await deps.capture.insertEvalCase({
    workspaceId,
    agentId: agent.id,
    name: finding.title,
    inputDiff: hunk.text,
    inputMeta: { source: SOURCE, finding_id: finding.id, run_id: source.runId, pr_id: source.prId },
    expectedOutput: {
      severity: finding.severity,
      category: finding.category,
      title: finding.title,
      file: finding.file,
      start_line: finding.start_line,
      end_line: finding.end_line,
      rationale: finding.rationale,
      suggestion: finding.suggestion ?? null,
    },
  });
  return { eval_case_id: created.id, created: true };
}

function diffUnavailable(): AppError {
  return new AppError('diff_unavailable', 'The diff for this finding is no longer available', 422);
}

/** The finding's hunk, or null; a diff that cannot be loaded is `diff_unavailable`. */
async function diffHunk(deps: EvalCaseDeps, workspaceId: string, prId: string, file: string, line: number) {
  try {
    const pull = await deps.pulls.getPull(workspaceId, prId);
    const repo = pull ? await deps.pulls.getRepo(pull.repoId) : undefined;
    if (!pull || !repo) return null;
    const diff = await deps.diffs.load(pull, repo);
    return hunkForLine(diff.raw, file, line);
  } catch {
    throw diffUnavailable();
  }
}
