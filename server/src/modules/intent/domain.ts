import type { RepoRef } from '@devdigest/shared';

/**
 * Pure parse of a PR body for issues it closes. Only closing keywords followed
 * by `#N`, `owner/repo#N` or an issue URL count; "see #12" and a bare `#12`
 * are mentions, not links.
 */
const CLOSING =
  /\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\b:?\s+(?:https:\/\/github\.com\/([\w.-]+)\/([\w.-]+)\/issues\/(\d+)|([\w.-]+)\/([\w.-]+)#(\d+)|#(\d+))/gi;

/** An issue a closing keyword points at, with where in `body` the keyword starts. */
export interface ClosingReference {
  owner: string;
  repo: string;
  number: number;
  index: number;
}

const sameRepo = (owner: string, name: string, repo: RepoRef): boolean =>
  owner.toLowerCase() === repo.owner.toLowerCase() && name.toLowerCase() === repo.name.toLowerCase();

/** Every closing-keyword reference in `body`, in order; a bare `#N` belongs to `repo`. */
export function closingReferences(body: string, repo: RepoRef): ClosingReference[] {
  const out: ClosingReference[] = [];
  for (const m of body.matchAll(CLOSING)) {
    const index = m.index ?? 0;
    if (m[3]) out.push({ owner: m[1]!, repo: m[2]!, number: Number(m[3]), index });
    else if (m[6]) out.push({ owner: m[4]!, repo: m[5]!, number: Number(m[6]), index });
    else if (m[7]) out.push({ owner: repo.owner, repo: repo.name, number: Number(m[7]), index });
  }
  return out;
}

/** Issue numbers in `repo` that `body` closes, each once, in order of appearance. */
export function closingIssueNumbers(body: string, repo: RepoRef): number[] {
  const out: number[] = [];
  for (const ref of closingReferences(body, repo)) {
    if (sameRepo(ref.owner, ref.repo, repo) && !out.includes(ref.number)) out.push(ref.number);
  }
  return out;
}

/**
 * A reference found in PR / issue text. `ref` is the canonical form (the dedupe
 * key and what is shown to the user); the coordinates are what resolvers read.
 * `key` marks references the author flagged as the plan (`Spec:` lines, closing
 * keywords), so they win the doc budget.
 */
interface BaseReference {
  ref: string;
  key: boolean;
}
export type Reference =
  | (BaseReference & { kind: 'issue' | 'pull'; owner: string; repo: string; number: number })
  | (BaseReference & { kind: 'repo_doc' | 'changed_doc'; path: string })
  | (BaseReference & { kind: 'github_doc'; owner: string; repo: string; gitRef: string; path: string })
  | (BaseReference & { kind: 'gist'; gistId: string })
  | (BaseReference & { kind: 'web_doc' })
  | (BaseReference & { kind: 'unresolvable' });

export type ReferenceKind = Reference['kind'];
