import type {
  DocFetchFailure,
  IntentSource,
  IntentSourceKind,
  LinkedRef,
  MissingContext,
  RepoRef,
} from '@devdigest/shared';
import { ConfigError } from '../../platform/errors.js';
import type { Reference } from './domain.js';
import type { ResolverDeps } from './ports.js';
import { parseReferences, toFetchUrl } from './references.js';

/**
 * Resolves the references of a PR into text, keeping the spec's invariant: every
 * reference ends up exactly once either in `sources` (`used` / `truncated`) or in
 * `missing` (`{ref, reason}`), never silently dropped. Reasons come from a fixed
 * vocabulary; raw error text from providers never leaves this module.
 */

export interface ResolveContext {
  repo: RepoRef;
  prNumber: number;
  headSha: string;
  /** Issues GitHub reports as closed by the PR (resolved before parsed ones). */
  linkedRefs?: LinkedRef[];
}

export interface ResolvedIssue {
  ref: string;
  title: string;
  body: string;
}

export interface ResolvedDoc {
  ref: string;
  text: string;
}

export interface Resolution {
  issues: ResolvedIssue[];
  docs: ResolvedDoc[];
  sources: IntentSource[];
  missing: MissingContext[];
}

export const MAX_ISSUES = 3;
export const MAX_DOCS = 5;
export const ISSUE_BODY_CHARS = 3000;
export const DOC_CHARS = 24_000;

const REASON = {
  notConnected: 'GitHub not connected',
  issueUnavailable: 'issue not found or not accessible',
  fileUnavailable: 'file not found or not accessible',
  notAtHead: 'not found at PR head',
  gistUnavailable: 'gist not found or not accessible',
  empty: 'empty document',
  unresolvable: 'not a resolvable link',
  foreignRelative: "relative path in another repo's issue",
  issueLimit: `limit: max ${MAX_ISSUES} issues`,
  docLimit: `limit: max ${MAX_DOCS} docs`,
  fetchFailed: 'network error',
} as const;

const FETCH_REASON: Record<DocFetchFailure, string> = {
  blocked_address: 'blocked address',
  unsupported_scheme: 'unsupported scheme',
  blocked_port: 'blocked port',
  too_many_redirects: 'too many redirects',
  timeout: 'timed out',
  requires_auth: 'requires auth',
  http_error: 'HTTP error',
  unsupported_format: 'unsupported format',
  no_readable_content: 'no readable content (requires auth or JS-rendered)',
  network_error: 'network error',
};

type IssueRef = Extract<Reference, { kind: 'issue' | 'pull' }>;
type DocRef = Exclude<Reference, IssueRef | { kind: 'unresolvable' }>;

/** What reading one reference produced: text, or a fixed reason it could not be read. */
type Read = { ok: true; text: string; truncated: boolean } | { ok: false; reason: string };

const isIssue = (r: Reference): r is IssueRef => r.kind === 'issue' || r.kind === 'pull';
const isDoc = (r: Reference): r is DocRef => !isIssue(r) && r.kind !== 'unresolvable';

/** Dedupes by canonical `ref`; `key` is OR-ed and a changed doc outranks a plain repo doc. */
function dedupe<T extends Reference>(refs: T[]): T[] {
  const byRef = new Map<string, T>();
  for (const r of refs) {
    const seen = byRef.get(r.ref);
    if (!seen) byRef.set(r.ref, r);
    else byRef.set(r.ref, { ...(r.kind === 'changed_doc' ? r : seen), key: seen.key || r.key });
  }
  return [...byRef.values()];
}

/** Stable order: changed docs, then key (`Spec:`-type) docs, then the rest. */
function byDocPriority(docs: DocRef[]): DocRef[] {
  const rank = (d: DocRef): number => (d.kind === 'changed_doc' ? 0 : d.key ? 1 : 2);
  return docs.map((d, i) => ({ d, i })).sort((a, b) => rank(a.d) - rank(b.d) || a.i - b.i).map((x) => x.d);
}

const linkedToIssue = (l: LinkedRef): IssueRef => ({
  kind: 'issue',
  ref: `https://github.com/${l.owner}/${l.repo}/issues/${l.number}`,
  key: true,
  owner: l.owner,
  repo: l.repo,
  number: l.number,
});

const githubFailure = (err: unknown, otherwise: string): string =>
  err instanceof ConfigError ? REASON.notConnected : otherwise;

export async function resolveReferences(
  refs: Reference[],
  ctx: ResolveContext,
  deps: ResolverDeps,
): Promise<Resolution> {
  const out: Resolution = { issues: [], docs: [], sources: [], missing: [] };
  const counters = { issue: 0, doc: 0 };

  const record = (
    kind: IntentSourceKind,
    group: 'issue' | 'doc',
    ref: string,
    outcome: { status: 'used' | 'truncated'; chars: number; title?: string } | { reason: string },
    title?: string,
  ): void => {
    const id = `${group}-${++counters[group]}`;
    if ('reason' in outcome) {
      out.sources.push({ id, kind, ref, title, status: 'unavailable', chars: 0, reason: outcome.reason });
      out.missing.push({ ref, reason: outcome.reason });
    } else {
      out.sources.push({ id, kind, ref, title: outcome.title ?? title, status: outcome.status, chars: outcome.chars });
    }
  };

  const unique = dedupe(refs);
  const unresolvable = unique.filter((r) => r.kind === 'unresolvable');
  const noted = new Set<string>();
  const noteUnresolvable = (r: Reference): void => {
    if (noted.has(r.ref)) return;
    noted.add(r.ref);
    out.missing.push({ ref: r.ref, reason: REASON.unresolvable });
  };

  // ---- Issues: linked first, then keyword-closed, then mentioned. ----
  const issueRefs = dedupe([
    ...(ctx.linkedRefs ?? []).map(linkedToIssue),
    ...unique.filter(isIssue).filter((r) => r.key),
    ...unique.filter(isIssue).filter((r) => !r.key),
  ]);
  const takenIssues = issueRefs.slice(0, MAX_ISSUES);
  for (const skipped of issueRefs.slice(MAX_ISSUES)) {
    record(skipped.kind, 'issue', skipped.ref, { reason: REASON.issueLimit });
  }
  const fetched = await Promise.all(takenIssues.map((r) => readIssue(r, deps)));
  const hopRefs: Reference[] = [];
  const foreignPaths = new Set<string>();
  takenIssues.forEach((r, i) => {
    const got = fetched[i]!;
    if ('reason' in got) return record(r.kind, 'issue', r.ref, got);
    const body = got.body.slice(0, ISSUE_BODY_CHARS);
    out.issues.push({ ref: r.ref, title: got.title, body });
    record(r.kind, 'issue', r.ref, {
      status: got.body.length > ISSUE_BODY_CHARS ? 'truncated' : 'used',
      chars: got.title.length + body.length,
    }, got.title);
    // One hop: documents named in the issue, but never further issues. A bare path
    // there is relative to the issue's own repository: in another repo it cannot be read
    // from this PR's head, so it is reported as missing rather than resolved or dropped.
    // Explicit blob/raw URLs stay readable `github_doc`s with their git ref.
    const sameRepo = r.owner.toLowerCase() === ctx.repo.owner.toLowerCase() && r.repo.toLowerCase() === ctx.repo.name.toLowerCase();
    for (const found of parseReferences(got.body, {
      owner: r.owner,
      repo: r.repo,
      prNumber: ctx.prNumber,
      explicitUrlsAreGithubDocs: !sameRepo,
    })) {
      if (isIssue(found)) continue;
      if (found.kind === 'repo_doc' && !sameRepo) {
        const ref = `${r.owner}/${r.repo}:${found.path}`;
        if (!foreignPaths.has(ref)) {
          foreignPaths.add(ref);
          out.missing.push({ ref, reason: REASON.foreignRelative });
        }
        continue;
      }
      hopRefs.push(found);
    }
  });

  // ---- Docs: changed, key, rest; PR's own refs before issue-derived ones. ----
  const docCandidates = dedupe([...unique.filter(isDoc), ...hopRefs.filter(isDoc)]).filter(isDoc);
  const ordered = byDocPriority(docCandidates);
  const takenDocs = ordered.slice(0, MAX_DOCS);
  for (const skipped of ordered.slice(MAX_DOCS)) {
    record(skipped.kind, 'doc', skipped.ref, { reason: REASON.docLimit });
  }
  const head = headReader(ctx, deps);
  const reads = await Promise.all(takenDocs.map((d) => readDoc(d, ctx, deps, head)));
  takenDocs.forEach((d, i) => {
    const got = reads[i]!;
    if (!got.ok) return record(d.kind, 'doc', d.ref, { reason: got.reason });
    const text = got.text.slice(0, DOC_CHARS);
    out.docs.push({ ref: d.ref, text });
    record(d.kind, 'doc', d.ref, {
      status: got.truncated || got.text.length > DOC_CHARS ? 'truncated' : 'used',
      chars: text.length,
    });
  });

  for (const r of [...unresolvable, ...hopRefs.filter((h) => h.kind === 'unresolvable')]) noteUnresolvable(r);
  return out;
}

async function readIssue(
  r: IssueRef,
  deps: ResolverDeps,
): Promise<{ title: string; body: string } | { reason: string }> {
  try {
    const issue = await deps.github.getIssue({ owner: r.owner, name: r.repo }, r.number);
    return { title: issue.title, body: issue.body ?? '' };
  } catch (err) {
    return { reason: githubFailure(err, REASON.issueUnavailable) };
  }
}

/**
 * Reads files of the PR repo at its head commit. `fetchPullHead` runs at most
 * once per resolution, lazily; if it fails the git route is off for every doc.
 */
function headReader(ctx: ResolveContext, deps: ResolverDeps): (path: string) => Promise<string | null | undefined> {
  let ready: Promise<boolean> | undefined;
  const ensure = (): Promise<boolean> =>
    (ready ??= deps.git.fetchPullHead(ctx.repo, ctx.prNumber).then(
      () => true,
      () => false,
    ));
  /** The file text, `null` when it is absent at head, `undefined` when git could not answer. */
  return async (path) => {
    if (!(await ensure())) return undefined;
    try {
      return await deps.git.readFileAt(ctx.repo, ctx.headSha, path);
    } catch {
      return undefined;
    }
  };
}

async function readDoc(
  d: DocRef,
  ctx: ResolveContext,
  deps: ResolverDeps,
  readAtHead: (path: string) => Promise<string | null | undefined>,
): Promise<Read> {
  const finish = (text: string, truncated = false, emptyReason: string = REASON.empty): Read =>
    text.trim() === '' ? { ok: false, reason: emptyReason } : { ok: true, text, truncated };
  switch (d.kind) {
    case 'repo_doc':
    case 'changed_doc': {
      const local = await readAtHead(d.path);
      if (typeof local === 'string') return finish(local);
      if (local === null) return { ok: false, reason: REASON.notAtHead };
      try {
        return finish(await deps.github.getContent(ctx.repo, ctx.headSha, d.path));
      } catch (err) {
        return { ok: false, reason: githubFailure(err, REASON.notAtHead) };
      }
    }
    case 'github_doc':
      try {
        return finish(await deps.github.getContent({ owner: d.owner, name: d.repo }, d.gitRef, d.path));
      } catch (err) {
        return { ok: false, reason: githubFailure(err, REASON.fileUnavailable) };
      }
    case 'gist':
      try {
        const gist = await deps.github.getGist(d.gistId);
        const text = gist.files.map((f) => `# ${f.filename}\n${f.content}`).join('\n\n');
        return finish(gist.files.length ? text : '', gist.files.some((f) => f.truncated));
      } catch (err) {
        return { ok: false, reason: githubFailure(err, REASON.gistUnavailable) };
      }
    case 'web_doc':
      try {
        const res = await deps.docFetcher.fetchText(toFetchUrl(d.ref));
        return res.ok ? finish(res.text, res.truncated) : { ok: false, reason: FETCH_REASON[res.reason] ?? REASON.fetchFailed };
      } catch {
        return { ok: false, reason: REASON.fetchFailed };
      }
  }
}
