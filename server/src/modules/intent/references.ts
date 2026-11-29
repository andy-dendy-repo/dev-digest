import { closingReferences, type Reference } from './domain.js';

/**
 * Pure extraction of linked plans, specs and tickets from PR / issue text
 * (spec §2). No I/O: it only reads strings.
 */

export interface ParseContext {
  owner: string;
  repo: string;
  prNumber: number;
  /**
   * Set when `owner`/`repo` is the repository of a linked issue that is not the PR's own:
   * an explicit blob/raw URL stays a `github_doc` (keeping its git ref) even when it points
   * at that repo, so only bare paths are classified as repo-relative `repo_doc`.
   */
  explicitUrlsAreGithubDocs?: boolean;
}

/** Hard cap on scanned text; bounded quantifiers below keep each scan linear on top of it. */
const MAX_TEXT = 200_000;

const IMAGE_WRAPPED_LINK = /\[!\[[^\]\n]{0,200}\]\([^)\n]{0,500}\)\]\([^)\n]{0,500}\)/g;
const IMAGE = /!\[[^\]\n]{0,200}\]\([^)\n]{0,500}\)/g;
const LINK = /\[[^\]\n]{0,200}\]\(\s{0,5}([^)\s]{1,500})(?:\s+"[^"\n]{0,200}")?\s{0,5}\)/g;
const BARE_URL = /https?:\/\/[^\s<>()[\]"'`]+/g;
/** `specs/…`, `docs/…` and `./…` paths in prose; must not continue a longer path or word. */
const BARE_PATH = /(?<![\w/.-])(?:\.\/[\w.\-/]+|(?:specs|docs)\/[\w.\-/]+)/g;
/** Any path-looking token; used inside `Spec:`-type lines, where the author meant a document. */
const LABEL_PATH = /(?<![\w/.-])(?:\.\/)?[\w.-]+(?:\/[\w.-]+)*/g;
const LABEL_LINE =
  /^[ \t>*-]{0,10}(?:\*\*)?(?:spec|plan|design|rfc|adr)(?:\*\*)?[ \t]{0,5}:[ \t]{0,5}(?:\*\*)?[ \t]{0,5}([^\n]+)$/gim;

const IMAGE_EXT = /\.(?:png|jpe?g|gif|svg|webp|ico|bmp|avif)$/i;
const FILE_EXT = /\.[A-Za-z0-9]{1,8}$/;
const DOC_EXT = /\.(?:md|markdown|txt|rst|adoc)$/i;
const TRAILING_PUNCT = /[.,;:!?'"*]+$/;
const MAX_UNRESOLVABLE = 200;

interface Candidate {
  index: number;
  ref: Reference;
}

const sameRepo = (owner: string, name: string, ctx: ParseContext): boolean =>
  owner.toLowerCase() === ctx.owner.toLowerCase() && name.toLowerCase() === ctx.repo.toLowerCase();

/** Runs `re` over `work`, reports each match and blanks it out so later passes skip it. */
function consume(work: string, re: RegExp, onMatch: (m: RegExpMatchArray, index: number) => void): string {
  let out = '';
  let last = 0;
  for (const m of work.matchAll(re)) {
    const index = m.index ?? 0;
    onMatch(m, index);
    out += work.slice(last, index) + ' '.repeat(m[0].length);
    last = index + m[0].length;
  }
  return out + work.slice(last);
}

function decode(path: string): string {
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
}

function githubDoc(owner: string, repo: string, gitRef: string, rawPath: string, ctx: ParseContext): Reference | null {
  const path = decode(rawPath).replace(/\/+$/, '');
  if (!path || IMAGE_EXT.test(path)) return null;
  if (!ctx.explicitUrlsAreGithubDocs && sameRepo(owner, repo, ctx)) return { kind: 'repo_doc', ref: path, key: false, path };
  return { kind: 'github_doc', ref: `https://github.com/${owner}/${repo}/blob/${gitRef}/${path}`, key: false, owner, repo, gitRef, path };
}

/** Classifies an absolute http(s) URL; null when it is noise (badge, own PR, image, CI). */
function classifyUrl(raw: string, ctx: ParseContext): Reference | null {
  const stripped = raw.split('#')[0]!.replace(TRAILING_PUNCT, '');
  let url: URL;
  try {
    url = new URL(stripped);
  } catch {
    return null;
  }
  const host = url.hostname.toLowerCase();
  const path = url.pathname;
  if (host === 'img.shields.io' || host.endsWith('.shields.io') || /badge\.svg$/i.test(path)) return null;
  if (path.includes('/actions/workflows/')) return null;
  if (IMAGE_EXT.test(path)) return null;

  if (host === 'github.com' || host === 'www.github.com') {
    const issue = /^\/([^/]+)\/([^/]+)\/(issues|pull)\/(\d+)(?:\/.*)?$/.exec(path);
    if (issue) {
      const [, o, r, type, n] = issue as unknown as [string, string, string, string, string];
      const number = Number(n);
      const same = sameRepo(o, r, ctx);
      if (type === 'pull' && same && number === ctx.prNumber) return null;
      const owner = same ? ctx.owner : o;
      const repo = same ? ctx.repo : r;
      const kind = type === 'pull' ? 'pull' : 'issue';
      return { kind, ref: `https://github.com/${owner}/${repo}/${type}/${number}`, key: false, owner, repo, number };
    }
    const blob = /^\/([^/]+)\/([^/]+)\/blob\/([^/]+)\/(.+)$/.exec(path);
    if (blob) return githubDoc(blob[1]!, blob[2]!, blob[3]!, blob[4]!, ctx);
  }
  if (host === 'raw.githubusercontent.com') {
    const rawDoc = /^\/([^/]+)\/([^/]+)\/([^/]+)\/(.+)$/.exec(path);
    if (rawDoc) return githubDoc(rawDoc[1]!, rawDoc[2]!, rawDoc[3]!, rawDoc[4]!, ctx);
  }
  if (host === 'gist.github.com') {
    const parts = path.split('/').filter(Boolean);
    const gistId = parts[parts.length - 1];
    if (gistId && parts.length <= 2) {
      return { kind: 'gist', ref: `https://gist.github.com/${parts.join('/')}`, key: false, gistId };
    }
  }
  return { kind: 'web_doc', ref: stripped, key: false };
}

/** A repo-relative path from prose or a link target; null when it is not a document. */
function classifyPath(raw: string): Reference | null {
  const path = raw.split('#')[0]!.split('?')[0]!.replace(TRAILING_PUNCT, '').replace(/^(?:\.\/)+/, '').replace(/^\/+/, '');
  if (!path || path.includes('..') || IMAGE_EXT.test(path) || !FILE_EXT.test(path)) return null;
  return { kind: 'repo_doc', ref: path, key: false, path };
}

/** A markdown-link target: an http(s) URL, a repo path, or noise (anchor, mailto, other scheme). */
function classifyTarget(target: string, ctx: ParseContext): Reference | null {
  if (/^https?:\/\//i.test(target)) return classifyUrl(target, ctx);
  if (target.startsWith('#') || /^[a-z][a-z0-9+.-]*:/i.test(target)) return null;
  return classifyPath(target);
}

/** Finds every reference in `text` (offsets are relative to it, shifted by `base`). */
function extract(text: string, base: number, broadPaths: boolean, ctx: ParseContext): Candidate[] {
  const found: Candidate[] = [];
  const add = (ref: Reference | null, index: number): void => {
    if (ref) found.push({ index: base + index, ref });
  };

  let work = consume(text, IMAGE_WRAPPED_LINK, () => undefined);
  work = consume(work, IMAGE, () => undefined);
  work = consume(work, LINK, (m, i) => add(classifyTarget(m[1]!, ctx), i));
  work = consume(work, BARE_URL, (m, i) => add(classifyUrl(m[0], ctx), i));
  if (broadPaths) {
    consume(work, LABEL_PATH, (m, i) => {
      if (m[0].includes('/') || DOC_EXT.test(m[0])) add(classifyPath(m[0]), i);
    });
  } else {
    consume(work, BARE_PATH, (m, i) => {
      // `./` paths must be markdown; `specs/`/`docs/` paths need any file extension.
      if (m[0].startsWith('./') && !/\.md$/i.test(m[0].replace(TRAILING_PUNCT, ''))) return;
      add(classifyPath(m[0]), i);
    });
  }
  return found;
}

/**
 * References in `text`, in order of first appearance, deduped by canonical
 * `ref` (the `key` flag survives if any occurrence had it). Bare `#12` and
 * "see #12" are mentions, not references.
 */
export function parseReferences(text: string, ctx: ParseContext): Reference[] {
  const input = text.length > MAX_TEXT ? text.slice(0, MAX_TEXT) : text;
  const candidates: Candidate[] = [];

  for (const c of closingReferences(input, { owner: ctx.owner, name: ctx.repo })) {
    const same = sameRepo(c.owner, c.repo, ctx);
    const owner = same ? ctx.owner : c.owner;
    const repo = same ? ctx.repo : c.repo;
    candidates.push({
      index: c.index,
      ref: { kind: 'issue', ref: `https://github.com/${owner}/${repo}/issues/${c.number}`, key: true, owner, repo, number: c.number },
    });
  }

  // `Spec:`-type lines are key references; they are consumed so the general pass skips them.
  const general = consume(input, LABEL_LINE, (m, lineIndex) => {
    const value = m[1]!;
    const base = lineIndex + m[0].length - value.length;
    const inLine = extract(value, base, true, ctx);
    if (inLine.length === 0) {
      const label = value.trim().replace(TRAILING_PUNCT, '').slice(0, MAX_UNRESOLVABLE);
      if (label) candidates.push({ index: base, ref: { kind: 'unresolvable', ref: label, key: true } });
    }
    for (const c of inLine) candidates.push({ index: c.index, ref: { ...c.ref, key: true } });
  });
  candidates.push(...extract(general, 0, false, ctx));

  candidates.sort((a, b) => a.index - b.index);
  const byRef = new Map<string, Reference>();
  for (const { ref } of candidates) {
    const seen = byRef.get(ref.ref);
    if (!seen) byRef.set(ref.ref, ref);
    else if (ref.key && !seen.key) byRef.set(ref.ref, { ...seen, key: true });
  }
  return [...byRef.values()];
}

const CHANGED_DOC_PREFIXES = ['specs/', 'docs/adr/'];

/** Spec/plan/ADR files changed in the PR (`specs/**`, `**\/*.plan.md`, `docs/adr/**`) as key references. */
export function changedDocRefs(paths: string[]): Reference[] {
  const out: Reference[] = [];
  const seen = new Set<string>();
  for (const path of paths) {
    const isDoc =
      CHANGED_DOC_PREFIXES.some((p) => path.startsWith(p) && path.length > p.length) || path.endsWith('.plan.md');
    if (!isDoc || seen.has(path)) continue;
    seen.add(path);
    out.push({ kind: 'changed_doc', ref: path, key: true, path });
  }
  return out;
}

const GOOGLE_DOC = /^https:\/\/docs\.google\.com\/document\/d\/([\w-]+)(?:[/?#].*)?$/;

/** The URL to fetch for `url`: a Google Doc link becomes its plain-text export. */
export function toFetchUrl(url: string): string {
  const m = GOOGLE_DOC.exec(url);
  return m ? `https://docs.google.com/document/d/${m[1]}/export?format=txt` : url;
}
