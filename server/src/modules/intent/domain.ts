import type { RepoRef } from '@devdigest/shared';

/**
 * Pure parse of a PR body for issues it closes. Only closing keywords followed
 * by `#N`, `owner/repo#N` or an issue URL count; "see #12" and a bare `#12`
 * are mentions, not links.
 */
const CLOSING =
  /\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\b:?\s+(?:https:\/\/github\.com\/([\w.-]+)\/([\w.-]+)\/issues\/(\d+)|([\w.-]+)\/([\w.-]+)#(\d+)|#(\d+))/gi;

/** Issue numbers in `repo` that `body` closes, each once, in order of appearance. */
export function closingIssueNumbers(body: string, repo: RepoRef): number[] {
  const out: number[] = [];
  const same = (owner?: string, name?: string): boolean =>
    owner?.toLowerCase() === repo.owner.toLowerCase() && name?.toLowerCase() === repo.name.toLowerCase();
  for (const m of body.matchAll(CLOSING)) {
    let n: number | undefined;
    if (m[3]) n = same(m[1], m[2]) ? Number(m[3]) : undefined;
    else if (m[6]) n = same(m[4], m[5]) ? Number(m[6]) : undefined;
    else if (m[7]) n = Number(m[7]);
    if (n !== undefined && !out.includes(n)) out.push(n);
  }
  return out;
}
