import type { UnifiedDiff } from '@devdigest/shared';
import { parseUnifiedDiff } from './diff.js';
import type { PrFilePatch, ReviewPull, ReviewRepoRef } from './domain.js';
import type { DiffLoaderDeps, DiffNote, DiffSource } from './ports.js';

/**
 * Load the unified diff for a PR. Fetches the PR head and the base branch's tip
 * into the clone first (a PR pushed after the last clone sync has no head commit
 * there, and a stale base widens the diff to every commit merged since), then
 * prefers a real `git diff origin/<base>...head`; falls back to assembling a synthetic
 * unified diff from the persisted pr_files patches (so the reviewer works even
 * before a clone completes / in tests). Each step reports through `note`, so
 * the run trace says where the diff came from. An empty result is returned
 * as-is: rejecting it is the executor's call.
 */
export class DiffLoader implements DiffSource {
  constructor(private readonly deps: DiffLoaderDeps) {}

  async load(pull: ReviewPull, repo: ReviewRepoRef, note: DiffNote = () => undefined): Promise<UnifiedDiff> {
    const ref = { owner: repo.owner, name: repo.name };
    let gitReason = 'no changed files';
    try {
      const git = this.deps.git();
      // The clone is shared by every PR of the repo and may be weeks old: bring
      // in this PR's head and the base branch's current tip before diffing.
      const [head, base] = await Promise.allSettled([
        git.fetchPullHead(ref, pull.number),
        git.fetchBranch(ref, pull.base),
      ]);
      if (head.status === 'rejected') {
        note(`Could not fetch PR head (${messageOf(head.reason)}); trying the local clone`);
      }
      if (base.status === 'rejected') {
        note(`Could not refresh base ${pull.base} (${messageOf(base.reason)}); the diff may include unrelated commits`);
      }
      const diff = await git.diff(ref, `origin/${pull.base}`, pull.headSha);
      if (diff.files.length > 0) {
        note(`Diff from git: ${diff.files.length} file(s)`);
        return diff;
      }
    } catch (err) {
      gitReason = messageOf(err);
    }
    note(`git diff unavailable (${gitReason}); using stored GitHub patches`);
    const diff = diffFromPrFiles(await this.deps.pulls.getPrFiles(pull.id));
    note(`Diff from stored GitHub patches: ${diff.files.length} file(s)`);
    return diff;
  }
}

function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** Reconstruct a UnifiedDiff from persisted pr_files patches. */
export function diffFromPrFiles(files: PrFilePatch[]): UnifiedDiff {
  const parts: string[] = [];
  for (const f of files) {
    if (!f.patch) continue;
    parts.push(`diff --git a/${f.path} b/${f.path}`);
    parts.push(`--- a/${f.path}`);
    parts.push(`+++ b/${f.path}`);
    parts.push(f.patch);
  }
  return parseUnifiedDiff(parts.join('\n'));
}
