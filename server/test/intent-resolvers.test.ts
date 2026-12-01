import { describe, it, expect, vi } from 'vitest';
import type { DocFetchResult, DocFetcher, GitHubClient, IssueMeta, LinkedRef, RepoRef } from '@devdigest/shared';
import { MockGitClient } from '../src/adapters/mocks.js';
import { ConfigError, ExternalServiceError } from '../src/platform/errors.js';
import { changedDocRefs, parseReferences } from '../src/modules/intent/references.js';
import { resolveReferences } from '../src/modules/intent/resolvers.js';

/**
 * M3 Step 7 — resolvers + the reference invariant (spec §2). Contract assumed:
 *   resolveReferences(refs: Reference[], ctx, deps) → { issues, docs, sources, missing }
 *   ctx  = { repo: RepoRef, prNumber: number, headSha: string, linkedRefs?: LinkedRef[] }
 *   deps = { github: Pick<GitHubClient,'getIssue'|'getContent'|'getGist'>,
 *            git:    Pick<GitClient,'fetchPullHead'|'readFileAt'>,
 *            docFetcher: DocFetcher }
 *   issues  = [{ ref, title, body, ... }]   (resolved issue/pull texts, ≤ 3)
 *   docs    = [{ ref, text, ... }]          (resolved doc texts, ≤ 5)
 *   sources = IntentSource[] — every attempted ref with its status (never kind 'unresolvable')
 *   missing = MissingContext[] — repeats the `unavailable` sources; `unresolvable` refs live only here
 * `GitHubClient.getContent` takes (repo: RepoRef, ref, path) in this slice.
 * Reasons are a FIXED vocabulary; raw error text (SECRET_RAW below) must never appear.
 */
const REPO: RepoRef = { owner: 'acme', name: 'api' };
const HEAD = 'abc1234def';
const PR = 7;
const SECRET = 'SECRET_RAW token=ghp_leak';
const issueUrl = (n: number, repo = 'acme/api') => `https://github.com/${repo}/issues/${n}`;

const ok = (text: string, truncated = false): DocFetchResult => ({ ok: true, text, truncated });
const fail = (reason: string): DocFetchResult => ({ ok: false, reason } as DocFetchResult);
const LONG = 'A readable paragraph about the plan. '.repeat(8);

interface World {
  issues?: Record<string, IssueMeta | Error>; // key: owner/name#n
  filesAtHead?: Record<string, string>; // readFileAt (clone) by path
  contents?: Record<string, string>; // getContent by owner/name:path
  gists?: Record<string, { files: { filename: string; content: string; truncated: boolean }[] } | Error>;
  web?: Record<string, DocFetchResult | Error>;
}

function build(world: World = {}) {
  const git = new MockGitClient({ filesAt: world.filesAtHead ?? {} });
  const fetchPullHead = vi.spyOn(git, 'fetchPullHead');
  const github = {
    getIssue: vi.fn(async (repo: RepoRef, n: number): Promise<IssueMeta> => {
      const hit = world.issues?.[`${repo.owner}/${repo.name}#${n}`];
      if (!hit) throw new ExternalServiceError(`${SECRET} issue ${n} 404`);
      if (hit instanceof Error) throw hit;
      return hit;
    }),
    getContent: vi.fn(async (repo: RepoRef, _ref: string, path: string): Promise<string> => {
      const hit = world.contents?.[`${repo.owner}/${repo.name}:${path}`];
      if (hit === undefined) throw new ExternalServiceError(`${SECRET} ${path} 404`);
      return hit;
    }),
    getGist: vi.fn(async (id: string) => {
      const hit = world.gists?.[id];
      if (!hit) throw new ExternalServiceError(`${SECRET} gist ${id}`);
      if (hit instanceof Error) throw hit;
      return hit;
    }),
  } as unknown as Pick<GitHubClient, 'getIssue' | 'getContent' | 'getGist'> & {
    getIssue: ReturnType<typeof vi.fn>;
    getContent: ReturnType<typeof vi.fn>;
    getGist: ReturnType<typeof vi.fn>;
  };
  const docFetcher = {
    fetchText: vi.fn(async (url: string): Promise<DocFetchResult> => {
      const hit = world.web?.[url];
      if (!hit) return fail('network_error');
      if (hit instanceof Error) throw hit;
      return hit;
    }),
  } as unknown as DocFetcher & { fetchText: ReturnType<typeof vi.fn> };
  return { git, github, docFetcher, fetchPullHead };
}

type Built = ReturnType<typeof build>;
const run = (
  text: string,
  b: Built,
  extra: { linkedRefs?: LinkedRef[]; changed?: string[] } = {},
) => {
  const refs = [...parseReferences(text, { owner: 'acme', repo: 'api', prNumber: PR }), ...changedDocRefs(extra.changed ?? [])];
  return resolveReferences(
    refs,
    { repo: REPO, prNumber: PR, headSha: HEAD, linkedRefs: extra.linkedRefs ?? [] },
    { github: b.github, git: b.git, docFetcher: b.docFetcher },
  );
};

describe('reference invariant', () => {
  it('every reference ends in used/truncated sources XOR missing_context, exactly once', async () => {
    const world: World = {
      issues: {
        'acme/api#1': { number: 1, title: 'Rate limits', body: 'Need limits.\nSpec: specs/from-issue.md\nCloses #50\nhttps://github.com/acme/api/issues/51', state: 'open' },
        'other/lib#3': new ConfigError(`${SECRET} no token`),
      },
      filesAtHead: { 'specs/changed.md': LONG, 'specs/ok.md': LONG, 'specs/from-issue.md': LONG },
      contents: { 'other/lib:docs/x.md': LONG },
      web: {
        'https://example.com/ok': ok(LONG),
        'https://example.com/trunc': ok(LONG, true),
        'https://example.com/auth': fail('requires_auth'),
        'https://example.com/pdf': fail('unsupported_format'),
        'https://example.com/boom': new Error(SECRET),
      },
      gists: { aaaa1111: new ExternalServiceError(SECRET) },
    };
    const b = build(world);
    const body = [
      'Closes #2', // not found
      'https://github.com/other/lib/issues/3', // GitHub not connected
      'Spec: specs/ok.md',
      'Plan: specs/missing.md', // absent everywhere
      'Design: see the Notion page', // unresolvable
      'https://github.com/other/lib/blob/main/docs/x.md',
      'https://gist.github.com/alice/aaaa1111',
      'https://example.com/ok',
      'https://example.com/trunc',
      'https://example.com/auth',
      'https://example.com/pdf',
      'https://example.com/boom',
    ].join('\n');
    const linkedRefs: LinkedRef[] = [{ owner: 'acme', repo: 'api', number: 1 }];

    const res = await run(body, b, { linkedRefs, changed: ['specs/changed.md'] });

    const inputs = [
      issueUrl(1),
      issueUrl(2),
      issueUrl(3, 'other/lib'),
      'specs/ok.md',
      'specs/missing.md',
      'see the Notion page',
      'https://github.com/other/lib/blob/main/docs/x.md',
      'https://gist.github.com/alice/aaaa1111',
      'https://example.com/ok',
      'https://example.com/trunc',
      'https://example.com/auth',
      'https://example.com/pdf',
      'https://example.com/boom',
      'specs/changed.md',
      'specs/from-issue.md', // one-hop doc from issue #1's body
    ];
    for (const ref of inputs) {
      const read = res.sources.filter((s) => s.ref === ref && s.status !== 'unavailable').length;
      const missing = res.missing.filter((m) => m.ref === ref).length;
      expect(read + missing, `${ref}: read=${read} missing=${missing}`).toBe(1);
    }

    // sources: unique per ref, never an `unresolvable` kind, unavailable ones carry a reason and 0 chars
    const sourceRefs = res.sources.map((s) => s.ref);
    expect(new Set(sourceRefs).size).toBe(sourceRefs.length);
    expect(res.sources.map((s) => s.kind as string)).not.toContain('unresolvable');
    expect(new Set(res.sources.map((s) => s.id)).size).toBe(res.sources.length);
    for (const s of res.sources) {
      if (s.status === 'unavailable') {
        expect(s.chars).toBe(0);
        expect(s.reason).toBeTruthy();
        expect(res.missing).toContainEqual({ ref: s.ref, reason: s.reason });
      } else {
        expect(s.chars).toBeGreaterThan(0);
      }
    }
    // missing repeats exactly the unavailable sources (plus the unresolvable text)
    const unavailable = res.sources.filter((s) => s.status === 'unavailable').map((s) => s.ref);
    expect(res.missing.map((m) => m.ref).sort()).toEqual([...unavailable, 'see the Notion page'].sort());

    // the specific outcomes
    const status = (ref: string) => res.sources.find((s) => s.ref === ref)?.status;
    expect(status(issueUrl(1))).toBe('used');
    expect(status('specs/ok.md')).toBe('used');
    expect(status('specs/changed.md')).toBe('used');
    expect(status('specs/missing.md')).toBe('unavailable');
    expect(status(issueUrl(2))).toBe('unavailable');
    expect(status(issueUrl(3, 'other/lib'))).toBe('unavailable');
    expect(res.missing.find((m) => m.ref === issueUrl(3, 'other/lib'))?.reason).toBe('GitHub not connected');

    // no raw error text anywhere in what is persisted/shown
    expect(JSON.stringify([res.sources, res.missing])).not.toContain('SECRET_RAW');
    expect(JSON.stringify([res.sources, res.missing])).not.toContain('ghp_');
  });

  it('a failed fetch whose adapter throws (instead of returning a result) is still reported, safely', async () => {
    const b = build({ web: { 'https://example.com/boom': new Error(SECRET) } });
    const res = await run('https://example.com/boom', b);
    expect(res.sources).toHaveLength(1);
    expect(res.sources[0]).toMatchObject({ kind: 'web_doc', status: 'unavailable', chars: 0 });
    expect(res.missing).toEqual([{ ref: 'https://example.com/boom', reason: expect.any(String) }]);
    expect(res.missing[0]!.reason).not.toContain('SECRET_RAW');
    expect(res.docs).toEqual([]);
  });

  it('an unresolvable Spec: line is reported in missing, not silently dropped', async () => {
    const res = await run('Spec: see the Notion page', build());
    expect(res.missing).toEqual([{ ref: 'see the Notion page', reason: expect.any(String) }]);
    expect(res.docs).toEqual([]);
    expect(res.sources.filter((s) => s.status !== 'unavailable')).toEqual([]);
  });
});

describe('fixed reason strings per failure', () => {
  const url = 'https://example.com/d';
  it.each([
    ['requires_auth', fail('requires_auth'), 'requires auth'],
    ['unsupported_format', fail('unsupported_format'), 'unsupported format'],
    ['blocked_address', fail('blocked_address'), 'blocked address'],
    ['no_readable_content', fail('no_readable_content'), 'no readable content (requires auth or JS-rendered)'],
  ])('DocFetcher %s → "%s"', async (_k, result, reason) => {
    const res = await run(url, build({ web: { [url]: result } }));
    expect(res.missing).toEqual([{ ref: url, reason }]);
    expect(res.sources[0]).toMatchObject({ kind: 'web_doc', status: 'unavailable', reason });
  });

  it.each([
    ['timeout', 'timed out'],
    ['http_error', 'HTTP error'],
    ['network_error', 'network error'],
    ['blocked_port', 'blocked port'],
    ['too_many_redirects', 'too many redirects'],
    ['unsupported_scheme', 'unsupported scheme'],
  ])('DocFetcher %s → "%s"', async (code, reason) => {
    const res = await run(url, build({ web: { [url]: fail(code) } }));
    expect(res.missing).toEqual([{ ref: url, reason }]);
    expect(res.sources[0]).toMatchObject({ status: 'unavailable', reason });
  });

  it('GitHub without a token (ConfigError) → "GitHub not connected"', async () => {
    const res = await run('Closes #2', build({ issues: { 'acme/api#2': new ConfigError(SECRET) } }));
    expect(res.missing).toEqual([{ ref: issueUrl(2), reason: 'GitHub not connected' }]);
  });

  it('a GitHub 404/5xx on an issue gives a fixed reason without the provider text', async () => {
    const res = await run('Closes #2', build());
    expect(res.missing).toHaveLength(1);
    expect(res.missing[0]!.ref).toBe(issueUrl(2));
    expect(res.missing[0]!.reason).not.toContain('SECRET_RAW');
    expect(res.issues).toEqual([]);
  });

  it('a repo_doc absent at the PR head, in git and via the API → "not found at PR head"', async () => {
    const res = await run('Spec: specs/nope.md', build());
    expect(res.missing).toEqual([{ ref: 'specs/nope.md', reason: 'not found at PR head' }]);
  });
});

describe('repo_doc is read at the PR head', () => {
  it('reads via fetchPullHead + readFileAt(repo, head_sha, path), not the API', async () => {
    const b = build({ filesAtHead: { 'specs/a.md': LONG }, contents: { 'acme/api:specs/a.md': 'FROM_API' } });
    const res = await run('Spec: specs/a.md', b);

    expect(b.fetchPullHead).toHaveBeenCalledTimes(1);
    expect(b.fetchPullHead).toHaveBeenCalledWith(REPO, PR);
    expect(b.git.readAtCalls).toEqual([{ repo: REPO, ref: HEAD, path: 'specs/a.md' }]);
    expect(b.github.getContent).not.toHaveBeenCalled();
    expect(res.sources).toEqual([
      expect.objectContaining({ kind: 'repo_doc', ref: 'specs/a.md', status: 'used', chars: LONG.length }),
    ]);
    expect(res.docs[0]).toMatchObject({ ref: 'specs/a.md', text: LONG });
    expect(res.missing).toEqual([]);
  });

  it('falls back to getContent(repo, head_sha, path) when git fails (repo not cloned)', async () => {
    const b = build({ contents: { 'acme/api:specs/a.md': LONG } });
    vi.spyOn(b.git, 'readFileAt').mockRejectedValue(new Error('not a git repository'));
    const res = await run('Spec: specs/a.md', b);

    expect(b.github.getContent).toHaveBeenCalledWith(REPO, HEAD, 'specs/a.md');
    expect(res.sources[0]).toMatchObject({ kind: 'repo_doc', status: 'used' });
    expect(res.missing).toEqual([]);
  });

  it('falls back to getContent when fetchPullHead fails, and does not retry it per document', async () => {
    const b = build({ contents: { 'acme/api:specs/a.md': LONG, 'acme/api:specs/b.md': LONG } });
    b.fetchPullHead.mockRejectedValue(new Error('no network'));
    const res = await run('Spec: specs/a.md\nPlan: specs/b.md', b);

    expect(b.fetchPullHead).toHaveBeenCalledTimes(1);
    expect(b.github.getContent).toHaveBeenCalledTimes(2);
    expect(res.sources.map((s) => s.status)).toEqual(['used', 'used']);
  });

  it('calls fetchPullHead at most once for several repo docs (incl. changed docs)', async () => {
    const b = build({ filesAtHead: { 'specs/a.md': LONG, 'specs/b.md': LONG, 'specs/c.plan.md': LONG } });
    await run('Spec: specs/a.md\n[b](specs/b.md)', b, { changed: ['specs/c.plan.md'] });
    expect(b.fetchPullHead).toHaveBeenCalledTimes(1);
    expect(b.git.readAtCalls.map((c) => c.path).sort()).toEqual(['specs/a.md', 'specs/b.md', 'specs/c.plan.md']);
    expect(b.git.readAtCalls.every((c) => c.ref === HEAD)).toBe(true);
  });

  it('does not touch git at all when there is no repo doc', async () => {
    const b = build({ web: { 'https://example.com/x': ok(LONG) } });
    await run('https://example.com/x', b);
    expect(b.fetchPullHead).not.toHaveBeenCalled();
    expect(b.git.readAtCalls).toEqual([]);
  });

  it('classifies a document changed in the PR as changed_doc', async () => {
    const b = build({ filesAtHead: { 'specs/new.md': LONG } });
    const res = await run('', b, { changed: ['specs/new.md'] });
    expect(res.sources).toEqual([expect.objectContaining({ kind: 'changed_doc', ref: 'specs/new.md', status: 'used' })]);
  });
});

describe('other resolvers', () => {
  it('resolves issues, PRs (via getIssue) and cross-repo issues with their own repo', async () => {
    const b = build({
      issues: {
        'acme/api#2': { number: 2, title: 'Two', body: 'body two', state: 'open' },
        'acme/api#8': { number: 8, title: 'PR eight', body: 'pr body', state: 'open' },
        'other/lib#3': { number: 3, title: 'Three', body: 'body three', state: 'closed' },
      },
    });
    const res = await run(
      'Closes #2\nhttps://github.com/acme/api/pull/8\nhttps://github.com/other/lib/issues/3',
      b,
    );
    expect(b.github.getIssue).toHaveBeenCalledWith(REPO, 2);
    expect(b.github.getIssue).toHaveBeenCalledWith(REPO, 8);
    expect(b.github.getIssue).toHaveBeenCalledWith({ owner: 'other', name: 'lib' }, 3);
    expect(res.sources.map((s) => [s.kind, s.status])).toEqual([
      ['issue', 'used'],
      ['pull', 'used'],
      ['issue', 'used'],
    ]);
    expect(res.issues.map((i) => i.title)).toEqual(['Two', 'PR eight', 'Three']);
  });

  it('reads a cross-repo blob through getContent with the blob ref and path', async () => {
    const b = build({ contents: { 'other/lib:docs/x.md': LONG } });
    const res = await run('https://github.com/other/lib/blob/v1.2/docs/x.md', b);
    expect(b.github.getContent).toHaveBeenCalledWith({ owner: 'other', name: 'lib' }, 'v1.2', 'docs/x.md');
    expect(res.sources[0]).toMatchObject({ kind: 'github_doc', status: 'used' });
  });

  it('reads a gist; a file GitHub truncated makes the source `truncated` (still not missing)', async () => {
    const b = build({
      gists: { aaaa1111: { files: [{ filename: 'plan.md', content: LONG, truncated: true }] } },
    });
    const res = await run('https://gist.github.com/alice/aaaa1111', b);
    expect(b.github.getGist).toHaveBeenCalledWith('aaaa1111');
    expect(res.sources[0]).toMatchObject({ kind: 'gist', status: 'truncated' });
    expect(res.missing).toEqual([]);
    expect(res.docs[0]!.text).toContain('readable paragraph');
  });

  it('fetches web docs through DocFetcher; a truncated fetch is `truncated`, not missing', async () => {
    const b = build({ web: { 'https://example.com/a': ok(LONG), 'https://example.com/b': ok(LONG, true) } });
    const res = await run('https://example.com/a\nhttps://example.com/b', b);
    expect(res.sources.map((s) => [s.ref, s.status])).toEqual([
      ['https://example.com/a', 'used'],
      ['https://example.com/b', 'truncated'],
    ]);
    expect(res.missing).toEqual([]);
  });

  it('sends a Google Docs link to the fetcher as the /export?format=txt URL', async () => {
    const edit = 'https://docs.google.com/document/d/1AbC/edit?usp=sharing';
    const exportUrl = 'https://docs.google.com/document/d/1AbC/export?format=txt';
    const b = build({ web: { [exportUrl]: ok(LONG) } });
    const res = await run(edit, b);
    expect(b.docFetcher.fetchText).toHaveBeenCalledWith(exportUrl);
    expect(res.sources[0]).toMatchObject({ kind: 'web_doc', ref: edit, status: 'used' });
  });
});

describe('limits', () => {
  it('resolves at most 3 issues (linked_refs first), the rest are missing with a `limit:` reason', async () => {
    const issues: World['issues'] = {};
    for (const n of [10, 11, 1, 2]) issues[`acme/api#${n}`] = { number: n, title: `T${n}`, body: `b${n}`, state: 'open' };
    const b = build({ issues });
    const res = await run('Closes #1\nCloses #2', b, {
      linkedRefs: [
        { owner: 'acme', repo: 'api', number: 10 },
        { owner: 'acme', repo: 'api', number: 11 },
      ],
    });

    expect(b.github.getIssue).toHaveBeenCalledTimes(3);
    expect(res.issues.map((i) => i.ref)).toEqual([issueUrl(10), issueUrl(11), issueUrl(1)]);
    expect(res.missing).toEqual([{ ref: issueUrl(2), reason: 'limit: max 3 issues' }]);
    expect(res.sources.find((s) => s.ref === issueUrl(2))).toMatchObject({ kind: 'issue', status: 'unavailable', chars: 0 });
  });

  it('a linked_ref that the body also mentions is resolved once', async () => {
    const b = build({ issues: { 'acme/api#1': { number: 1, title: 'T', body: 'b', state: 'open' } } });
    const res = await run('Closes #1', b, { linkedRefs: [{ owner: 'acme', repo: 'api', number: 1 }] });
    expect(b.github.getIssue).toHaveBeenCalledTimes(1);
    expect(res.sources).toHaveLength(1);
  });

  it('resolves at most 5 docs: changed docs first, then Spec:-type lines, then the rest', async () => {
    const web: Record<string, DocFetchResult> = {};
    for (const i of [1, 2, 3, 4, 5]) web[`https://example.com/w${i}`] = ok(LONG);
    const b = build({ web, filesAtHead: { 'specs/key.md': LONG, 'specs/changed.md': LONG } });
    const text = [1, 2, 3, 4, 5].map((i) => `https://example.com/w${i}`).join('\n') + '\nSpec: specs/key.md';
    const res = await run(text, b, { changed: ['specs/changed.md'] });

    const read = res.sources.filter((s) => s.status !== 'unavailable').map((s) => s.ref);
    expect(new Set(read)).toEqual(
      new Set(['specs/changed.md', 'specs/key.md', 'https://example.com/w1', 'https://example.com/w2', 'https://example.com/w3']),
    );
    expect(res.docs).toHaveLength(5);
    expect(b.docFetcher.fetchText).toHaveBeenCalledTimes(3);
    expect(res.missing).toEqual(
      expect.arrayContaining([
        { ref: 'https://example.com/w4', reason: 'limit: max 5 docs' },
        { ref: 'https://example.com/w5', reason: 'limit: max 5 docs' },
      ]),
    );
    expect(res.missing).toHaveLength(2);
  });
});

describe('one hop', () => {
  it('resolves doc refs found in an issue body, but never follows further issues', async () => {
    const b = build({
      issues: {
        'acme/api#1': {
          number: 1,
          title: 'Rate limits',
          body: 'Context.\nSpec: specs/from-issue.md\nSee https://example.com/from-issue\nCloses #50\nhttps://github.com/acme/api/issues/51\nhttps://github.com/acme/api/pull/52',
          state: 'open',
        },
      },
      filesAtHead: { 'specs/from-issue.md': LONG },
      web: { 'https://example.com/from-issue': ok(LONG) },
    });
    const res = await run('Closes #1', b);

    expect(b.github.getIssue).toHaveBeenCalledTimes(1);
    expect(b.github.getIssue).toHaveBeenCalledWith(REPO, 1);
    const read = res.sources.filter((s) => s.status !== 'unavailable').map((s) => s.ref);
    expect(read).toEqual(expect.arrayContaining([issueUrl(1), 'specs/from-issue.md', 'https://example.com/from-issue']));
    expect(read).not.toContain(issueUrl(50));
    expect(read).not.toContain(issueUrl(51));
    expect(res.issues.map((i) => i.ref)).toEqual([issueUrl(1)]);
    expect(res.docs.map((d) => d.ref).sort()).toEqual(['https://example.com/from-issue', 'specs/from-issue.md']);
  });

  it('reports a bare repo path from a cross-repo issue body as missing instead of resolving it against this repo', async () => {
    const b = build({
      issues: { 'other/lib#3': { number: 3, title: 'T', body: 'Spec: specs/theirs.md\nSee https://example.com/x', state: 'open' } },
      filesAtHead: { 'specs/theirs.md': LONG },
      contents: { 'acme/api:specs/theirs.md': LONG },
      web: { 'https://example.com/x': ok(LONG) },
    });
    const res = await run('https://github.com/other/lib/issues/3', b);

    expect(res.sources.map((s) => s.ref)).not.toContain('specs/theirs.md');
    expect(res.sources.map((s) => s.ref)).not.toContain('other/lib:specs/theirs.md');
    expect(res.missing).toEqual([{ ref: 'other/lib:specs/theirs.md', reason: "relative path in another repo's issue" }]);
    expect(b.git.readAtCalls).toEqual([]);
    expect(b.github.getContent).not.toHaveBeenCalled();
    // other kinds of doc in the same body are still followed
    expect(res.docs.map((d) => d.ref)).toEqual(['https://example.com/x']);
  });

  it('reports the same bare path once when two issues of the same foreign repo both mention it', async () => {
    const b = build({
      issues: {
        'other/lib#3': { number: 3, title: 'A', body: 'Spec: specs/theirs.md', state: 'open' },
        'other/lib#4': { number: 4, title: 'B', body: 'Spec: specs/theirs.md', state: 'open' },
      },
      filesAtHead: { 'specs/theirs.md': LONG },
    });
    const res = await run(`${issueUrl(3, 'other/lib')}\n${issueUrl(4, 'other/lib')}`, b);

    expect(res.missing).toEqual([{ ref: 'other/lib:specs/theirs.md', reason: "relative path in another repo's issue" }]);
    expect(res.sources.map((s) => s.ref)).not.toContain('other/lib:specs/theirs.md');
    expect(b.git.readAtCalls).toEqual([]);
    expect(b.github.getContent).not.toHaveBeenCalled();
  });

  it('a linked foreign issue whose body links a blob in its own repo resolves it as github_doc; a bare path there stays missing', async () => {
    const b = build({
      issues: {
        'other/lib#3': {
          number: 3,
          title: 'T',
          body: 'See https://github.com/other/lib/blob/main/docs/x.md\nSpec: specs/theirs.md',
          state: 'open',
        },
      },
      contents: { 'other/lib:docs/x.md': LONG },
    });
    const res = await run('', b, { linkedRefs: [{ owner: 'other', repo: 'lib', number: 3 }] });

    expect(b.github.getContent).toHaveBeenCalledWith({ owner: 'other', name: 'lib' }, 'main', 'docs/x.md');
    const blob = 'https://github.com/other/lib/blob/main/docs/x.md';
    expect(res.sources.find((s) => s.ref === blob)).toMatchObject({ kind: 'github_doc', status: 'used' });
    expect(res.missing.map((m) => m.ref)).not.toContain(blob);
    expect(res.missing).toContainEqual({ ref: 'other/lib:specs/theirs.md', reason: "relative path in another repo's issue" });
  });

  it('does not re-resolve a doc already referenced by the PR itself', async () => {
    const b = build({
      issues: { 'acme/api#1': { number: 1, title: 'T', body: 'Spec: specs/a.md', state: 'open' } },
      filesAtHead: { 'specs/a.md': LONG },
    });
    const res = await run('Closes #1\nSpec: specs/a.md', b);
    expect(b.git.readAtCalls).toHaveLength(1);
    expect(res.sources.filter((s) => s.ref === 'specs/a.md')).toHaveLength(1);
  });
});
