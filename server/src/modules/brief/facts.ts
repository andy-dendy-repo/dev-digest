import type { BriefInputName, BriefInputReason, BriefInputStatus } from '@devdigest/shared';
import { NotFoundError } from '../../platform/errors.js';
import { classifyFile } from '../smart-diff/classify.js';
import { SMART_DIFF_ROLE_ORDER } from '../smart-diff/constants.js';
import type { BriefFacts, BriefFile } from './domain.js';
import type { BriefDeps } from './ports.js';

export interface FactStatus {
  input: BriefInputName;
  status: Extract<BriefInputStatus, 'used' | 'missing' | 'empty'>;
  reason?: BriefInputReason;
}

export interface CollectedFacts {
  facts: BriefFacts;
  statuses: FactStatus[];
  /** Paths the model may cite: changed files, plus blast symbol and caller files when blast was used. */
  allowedFiles: ReadonlySet<string>;
}

const blank = (text: string | null | undefined): boolean => (text ?? '').trim().length === 0;

/** Smart Diff order: role order, then lines changed (largest first); ties keep their input order. */
function orderFiles(files: { path: string; additions: number; deletions: number }[]): BriefFile[] {
  return files
    .map((f, i) => ({ path: f.path, additions: f.additions, deletions: f.deletions, role: classifyFile(f.path), i }))
    .sort(
      (a, b) =>
        SMART_DIFF_ROLE_ORDER.indexOf(a.role) - SMART_DIFF_ROLE_ORDER.indexOf(b.role) ||
        b.additions + b.deletions - (a.additions + a.deletions) ||
        a.i - b.i,
    )
    .map(({ i: _i, ...f }) => f);
}

/**
 * Reads every computed fact the brief is built from. Each reader catches its own failure and
 * records the input as `missing` with a reason code, so one failed input never fails the brief.
 * Never starts an intent derivation and never calls a model.
 */
export async function collectFacts(deps: BriefDeps, workspaceId: string, prId: string): Promise<CollectedFacts> {
  const found = await deps.pulls.findPull(workspaceId, prId);
  if (!found) throw new NotFoundError('Pull request not found');
  const repoId = found.pull.repoId;

  const [{ detail, source }, peek, blast, docs] = await Promise.all([
    deps.loadDetail(workspaceId, prId),
    deps.intent.peek(workspaceId, prId).catch(() => null),
    deps.blast(workspaceId, prId).catch(() => null),
    readDocs(deps, workspaceId, repoId),
  ]);

  const statuses: FactStatus[] = [];

  statuses.push({ input: 'title', status: blank(detail.title) ? 'empty' : 'used' });
  statuses.push({ input: 'description', status: blank(detail.body) ? 'empty' : 'used' });

  const issue = detail.linked_issue ?? null;
  if (issue) statuses.push({ input: 'linked_issue', status: 'used' });
  else if (source === 'stored') statuses.push({ input: 'linked_issue', status: 'missing', reason: 'github_unreachable' });
  else statuses.push({ input: 'linked_issue', status: 'empty' });

  let intent: BriefFacts['intent'] = null;
  if (peek === null) {
    statuses.push({ input: 'intent', status: 'missing', reason: 'unavailable' });
  } else if ((peek.status === 'ready' || peek.status === 'stale') && peek.intent) {
    intent = peek.intent;
    statuses.push({ input: 'intent', status: 'used' });
  } else {
    const reason = peek.status === 'deriving' ? 'deriving' : peek.status === 'failed' ? 'derivation_failed' : 'not_derived';
    statuses.push({ input: 'intent', status: 'missing', reason });
  }

  let usableBlast: BriefFacts['blast'] = null;
  if (blast === null) {
    statuses.push({ input: 'blast_radius', status: 'missing', reason: 'unavailable' });
  } else if (blast.degraded) {
    statuses.push({ input: 'blast_radius', status: 'missing', reason: blast.reason ?? 'no_data' });
  } else {
    usableBlast = blast;
    statuses.push({ input: 'blast_radius', status: 'used' });
  }

  const files = orderFiles(detail.files);
  statuses.push({ input: 'diff_stats', status: files.length === 0 ? 'empty' : 'used' });

  if (docs.docs.length > 0) statuses.push({ input: 'project_context', status: 'used' });
  else if (docs.failed) statuses.push({ input: 'project_context', status: 'missing', reason: 'unavailable' });
  else statuses.push({ input: 'project_context', status: 'empty' });

  const allowed = new Set(files.map((f) => f.path));
  if (usableBlast) {
    for (const s of usableBlast.changed_symbols) allowed.add(s.file);
    for (const g of usableBlast.downstream) for (const c of g.callers) allowed.add(c.file);
  }

  return {
    facts: {
      title: detail.title,
      description: detail.body ?? '',
      linkedIssue: issue ? { title: issue.title, body: issue.body ?? '' } : null,
      intent,
      blast: usableBlast,
      files,
      docs: docs.docs,
    },
    statuses,
    allowedFiles: allowed,
  };
}

/** Union of every enabled agent's documents: agents A–Z, each path once at its first position. */
async function readDocs(
  deps: BriefDeps,
  workspaceId: string,
  repoId: string,
): Promise<{ docs: { path: string; text: string }[]; failed: boolean }> {
  let agents;
  try {
    agents = await deps.agents.listEnabled(workspaceId);
  } catch {
    return { docs: [], failed: true };
  }
  const ordered = [...agents].sort((a, b) => a.name.localeCompare(b.name));
  const docs: { path: string; text: string }[] = [];
  const seen = new Set<string>();
  let failed = false;
  for (const agent of ordered) {
    try {
      const resolved = await deps.projectContext.forRun(workspaceId, repoId, agent.id);
      for (const d of resolved.docs) {
        if (seen.has(d.path) || blank(d.text)) continue;
        seen.add(d.path);
        docs.push({ path: d.path, text: d.text });
      }
    } catch {
      failed = true;
    }
  }
  return { docs, failed };
}
