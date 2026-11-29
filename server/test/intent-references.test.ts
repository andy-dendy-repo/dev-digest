import { describe, it, expect } from 'vitest';
import { changedDocRefs, parseReferences, toFetchUrl } from '../src/modules/intent/references.js';

/**
 * M3 Step 6 — pure reference extraction (spec §2). Contract assumed:
 *   parseReferences(text, { owner, repo, prNumber }): Reference[]   (order of first appearance, deduped by `ref`)
 *   Reference = { kind, ref, key, ...coordinates }
 *     kind: 'issue' | 'pull' | 'repo_doc' | 'changed_doc' | 'github_doc' | 'gist' | 'web_doc' | 'unresolvable'
 *     ref (canonical):
 *       issue / pull  → full github.com URL, e.g. https://github.com/acme/api/issues/12
 *       repo_doc      → repo-relative path without leading "./" (blob/raw URLs of THIS repo collapse to it)
 *       github_doc    → blob URL of another repo (fragment stripped)
 *       gist          → gist URL;  web_doc → URL with the fragment stripped;  unresolvable → the free text
 *     coordinates: issue/pull {owner, repo, number}; repo_doc/changed_doc {path};
 *                  github_doc {owner, repo, gitRef, path}; gist {gistId}
 *     key: true for Spec:/Plan:/Design:/RFC:/ADR: lines and closing keywords
 *   changedDocRefs(paths): Reference[]  (kind 'changed_doc')
 *   toFetchUrl(url): string
 */
const CTX = { owner: 'acme', repo: 'api', prNumber: 7 };
type Row = [kind: string, ref: string, key: boolean];

const summarize = (text: string): Row[] =>
  parseReferences(text, CTX).map((r) => [r.kind, r.ref, r.key] as Row);

const ISSUE = (n: number, repo = 'acme/api') => `https://github.com/${repo}/issues/${n}`;

describe('parseReferences — what it finds', () => {
  const found: [label: string, text: string, expected: Row[]][] = [
    ['markdown link to a repo path', 'See [spec](specs/rate-limit.md) for details', [['repo_doc', 'specs/rate-limit.md', false]]],
    ['markdown link with a title', 'See [spec](specs/a.md "the spec")', [['repo_doc', 'specs/a.md', false]]],
    ['bare repo-relative docs path, trailing period stripped', 'Details in docs/design/limits.md.', [['repo_doc', 'docs/design/limits.md', false]]],
    ['bare ./ markdown file', 'Notes: ./NOTES.md', [['repo_doc', 'NOTES.md', false]]],
    ['bare URL', 'Read https://example.com/spec now', [['web_doc', 'https://example.com/spec', false]]],
    ['bare URL in parentheses / with trailing comma', '(https://example.com/a) and https://example.com/b, ok', [
      ['web_doc', 'https://example.com/a', false],
      ['web_doc', 'https://example.com/b', false],
    ]],
    ['markdown link to a web page; fragment stripped', '[RFC](https://example.com/rfc#section-2)', [['web_doc', 'https://example.com/rfc', false]]],
    ['Google Docs URL kept as the author wrote it', 'https://docs.google.com/document/d/1AbC/edit?usp=sharing', [
      ['web_doc', 'https://docs.google.com/document/d/1AbC/edit?usp=sharing', false],
    ]],
    ['Spec: line with a repo path is a key ref', 'Spec: specs/a.md', [['repo_doc', 'specs/a.md', true]]],
    ['Plan: line with a URL is a key ref', 'Plan: https://example.com/plan', [['web_doc', 'https://example.com/plan', true]]],
    ['ADR: line with a repo path', 'ADR: docs/adr/0001-limits.md', [['repo_doc', 'docs/adr/0001-limits.md', true]]],
    ['Design: / RFC: lines (case-insensitive label)', 'design: specs/d.md\nRFC: https://example.com/rfc/1', [
      ['repo_doc', 'specs/d.md', true],
      ['web_doc', 'https://example.com/rfc/1', true],
    ]],
    ['Spec: line with text that is no link is `unresolvable`, never dropped', 'Design: see the Notion page', [
      ['unresolvable', 'see the Notion page', true],
    ]],
    ['closing keyword #N', 'This closes #12', [['issue', ISSUE(12), true]]],
    ['closing keyword owner/repo#N (cross-repo)', 'Fixes other/lib#3', [['issue', ISSUE(3, 'other/lib'), true]]],
    ['closing keyword + issue URL yields ONE key issue', 'Resolves https://github.com/acme/api/issues/5', [['issue', ISSUE(5), true]]],
    ['issue URL without a keyword is not key', 'Related: https://github.com/acme/api/issues/9', [['issue', ISSUE(9), false]]],
    ['pull request URL', 'Follow-up of https://github.com/acme/api/pull/8', [['pull', 'https://github.com/acme/api/pull/8', false]]],
    ['cross-repo issue URL', 'https://github.com/other/lib/issues/4', [['issue', ISSUE(4, 'other/lib'), false]]],
    ['blob URL of THIS repo → repo_doc at its path', 'https://github.com/acme/api/blob/main/specs/a.md', [['repo_doc', 'specs/a.md', false]]],
    ['raw URL of THIS repo → repo_doc at its path', 'https://raw.githubusercontent.com/acme/api/main/specs/a.md', [['repo_doc', 'specs/a.md', false]]],
    ['blob URL of another repo → github_doc', 'https://github.com/other/lib/blob/main/docs/x.md', [
      ['github_doc', 'https://github.com/other/lib/blob/main/docs/x.md', false],
    ]],
    ['gist URL', 'https://gist.github.com/alice/abcdef1234567890', [['gist', 'https://gist.github.com/alice/abcdef1234567890', false]]],
  ];

  it.each(found)('%s', (_label, text, expected) => {
    expect(summarize(text)).toEqual(expected);
  });

  it('exposes the coordinates the resolvers need', () => {
    const [issue] = parseReferences('Fixes other/lib#3', CTX);
    expect(issue).toMatchObject({ kind: 'issue', owner: 'other', repo: 'lib', number: 3 });

    const [pull] = parseReferences('https://github.com/acme/api/pull/8', CTX);
    expect(pull).toMatchObject({ kind: 'pull', owner: 'acme', repo: 'api', number: 8 });

    const [own] = parseReferences('[s](./specs/a.md)', CTX);
    expect(own).toMatchObject({ kind: 'repo_doc', path: 'specs/a.md' });

    const [gh] = parseReferences('https://github.com/other/lib/blob/v1.2/docs/x.md', CTX);
    expect(gh).toMatchObject({ kind: 'github_doc', owner: 'other', repo: 'lib', gitRef: 'v1.2', path: 'docs/x.md' });

    const [gist] = parseReferences('https://gist.github.com/alice/abcdef1234567890', CTX);
    expect(gist).toMatchObject({ kind: 'gist', gistId: 'abcdef1234567890' });
  });
});

describe('parseReferences — what it drops', () => {
  it.each([
    ['an image', '![diagram](docs/arch.png)'],
    ['an image with a web URL', '![x](https://example.com/shot.png)'],
    ['a link-wrapped badge image', '[![CI](https://github.com/acme/api/actions/workflows/ci.yml/badge.svg)](https://github.com/acme/api/actions/workflows/ci.yml)'],
    ['a shields.io badge URL', 'https://img.shields.io/badge/coverage-90%25-green'],
    ['a badge.svg URL', 'https://example.com/ci/badge.svg'],
    ['a /actions/workflows/ URL', 'See https://github.com/acme/api/actions/workflows/ci.yml'],
    ["the PR's own URL", 'https://github.com/acme/api/pull/7'],
    ["the PR's own URL with a /files suffix", 'https://github.com/acme/api/pull/7/files'],
    ['a mailto link', '[mail me](mailto:dev@example.com)'],
    ['an in-page anchor', '[top](#usage)'],
    ['a bare #12', 'Related to #12'],
    ['"see #12"', 'see #12 and #13'],
    ['plain prose', 'Adds rate limiting to the public endpoints.'],
    ['empty text', ''],
  ])('drops %s', (_label, text) => {
    expect(summarize(text)).toEqual([]);
  });

  it('keeps real references next to dropped ones', () => {
    const text = '![logo](docs/logo.png)\n[![CI](https://img.shields.io/x.svg)](https://ci.example.com/run)\nSpec: specs/a.md';
    expect(summarize(text)).toEqual([['repo_doc', 'specs/a.md', true]]);
  });
});

describe('parseReferences — dedupe and order', () => {
  it('dedupes the same canonical ref across forms (link, bare URL, blob URL)', () => {
    const text = '[a](specs/a.md) then specs/a.md and https://github.com/acme/api/blob/main/specs/a.md';
    expect(summarize(text)).toEqual([['repo_doc', 'specs/a.md', false]]);
  });

  it('dedupes URLs and keeps the key flag if ANY occurrence is key', () => {
    const text = '[a](specs/a.md)\nSpec: specs/a.md\nhttps://example.com/x\nhttps://example.com/x#frag';
    expect(summarize(text)).toEqual([
      ['repo_doc', 'specs/a.md', true],
      ['web_doc', 'https://example.com/x', false],
    ]);
  });

  it('dedupes "closes #12" with the same issue URL', () => {
    const text = 'https://github.com/acme/api/issues/12\nCloses #12';
    expect(summarize(text)).toEqual([['issue', ISSUE(12), true]]);
  });

  it('keeps first-appearance order', () => {
    const text = 'https://example.com/z\nCloses #2\nspecs/m.md';
    expect(summarize(text).map((r) => r[1])).toEqual(['https://example.com/z', ISSUE(2), 'specs/m.md']);
  });
});

describe('changedDocRefs', () => {
  it('keeps only spec/plan/ADR paths and tags them changed_doc', () => {
    const refs = changedDocRefs([
      'specs/M3-intent-layer.md',
      'specs/sub/dir/notes.txt',
      'server/feature.plan.md',
      'x.plan.md',
      'docs/adr/0001-scope-filter.md',
      'src/index.ts',
      'docs/README.md',
      'README.md',
      'myspecs/a.md',
      'docs/adr',
    ]);
    expect(refs.map((r) => r.ref)).toEqual([
      'specs/M3-intent-layer.md',
      'specs/sub/dir/notes.txt',
      'server/feature.plan.md',
      'x.plan.md',
      'docs/adr/0001-scope-filter.md',
    ]);
    expect(refs.every((r) => r.kind === 'changed_doc')).toBe(true);
    expect(refs[0]).toMatchObject({ path: 'specs/M3-intent-layer.md' });
  });

  it('returns [] for no docs', () => {
    expect(changedDocRefs([])).toEqual([]);
    expect(changedDocRefs(['src/a.ts'])).toEqual([]);
  });
});

describe('toFetchUrl', () => {
  it.each([
    ['/edit with query', 'https://docs.google.com/document/d/1AbC_dEf-9/edit?usp=sharing', 'https://docs.google.com/document/d/1AbC_dEf-9/export?format=txt'],
    ['/edit with fragment', 'https://docs.google.com/document/d/1AbC/edit#heading=h.x', 'https://docs.google.com/document/d/1AbC/export?format=txt'],
    ['/view', 'https://docs.google.com/document/d/1AbC/view', 'https://docs.google.com/document/d/1AbC/export?format=txt'],
    ['bare doc id', 'https://docs.google.com/document/d/1AbC', 'https://docs.google.com/document/d/1AbC/export?format=txt'],
  ])('rewrites a Google Docs URL (%s)', (_l, input, expected) => {
    expect(toFetchUrl(input)).toBe(expected);
  });

  it('leaves other URLs untouched', () => {
    for (const u of ['https://example.com/spec?x=1', 'https://notion.so/Page-123', 'https://docs.google.com/spreadsheets/d/1AbC/edit']) {
      expect(toFetchUrl(u)).toBe(u);
    }
  });
});
