import { describe, it, expect } from 'vitest';
import { OctokitGitHubClient } from '../src/adapters/github/octokit.js';
import { ExternalServiceError, ValidationError } from '../src/platform/errors.js';

/**
 * M3 Step 4 — OctokitGitHubClient over a stub `fetch` injected through the
 * constructor's optional `{ fetch }` option (no network).
 */
const REPO = { owner: 'acme', name: 'api' };

interface Seen {
  url: string;
  method: string;
  headers: Headers;
  body: string | undefined;
}

function stubFetch(respond: (seen: Seen) => Response) {
  const calls: Seen[] = [];
  const fn = (async (input: unknown, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : (input as Request).url;
    const seen: Seen = {
      url,
      method: (init?.method ?? 'GET').toUpperCase(),
      headers: new Headers(init?.headers),
      body: typeof init?.body === 'string' ? init.body : undefined,
    };
    calls.push(seen);
    return respond(seen);
  }) as unknown as typeof fetch;
  return { fn, calls };
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('OctokitGitHubClient.getClosingIssues (GraphQL closingIssuesReferences)', () => {
  it('queries the GraphQL endpoint and maps nodes to LinkedRef[]', async () => {
    const { fn, calls } = stubFetch(() =>
      json({
        data: {
          repository: {
            pullRequest: {
              closingIssuesReferences: {
                nodes: [
                  { number: 3, repository: { name: 'api', owner: { login: 'acme' } } },
                  { number: 9, repository: { name: 'other', owner: { login: 'acme-labs' } } },
                ],
              },
            },
          },
        },
      }),
    );
    const client = new OctokitGitHubClient('tok', { fetch: fn });

    const refs = await client.getClosingIssues(REPO, 482);

    expect(refs).toEqual([
      { owner: 'acme', repo: 'api', number: 3 },
      { owner: 'acme-labs', repo: 'other', number: 9 },
    ]);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.method).toBe('POST');
    expect(calls[0]!.url).toContain('/graphql');
    expect(calls[0]!.body).toContain('closingIssuesReferences');
    expect(calls[0]!.body).toContain('482');
  });

  it('returns [] when the PR has no closing issues', async () => {
    const { fn } = stubFetch(() =>
      json({ data: { repository: { pullRequest: { closingIssuesReferences: { nodes: [] } } } } }),
    );
    const client = new OctokitGitHubClient('tok', { fetch: fn });
    await expect(client.getClosingIssues(REPO, 1)).resolves.toEqual([]);
  });

  it('keeps only complete nodes and does not throw on a partial GraphQL payload', async () => {
    const { fn } = stubFetch(() =>
      json({
        data: {
          repository: {
            pullRequest: {
              closingIssuesReferences: {
                nodes: [
                  null,
                  { number: 1 }, // no repository
                  { number: 2, repository: { name: 'api' } }, // no owner
                  { number: 3, repository: { name: 'api', owner: {} } }, // no login
                  { repository: { name: 'api', owner: { login: 'acme' } } }, // no number
                  { number: 4, repository: { name: 'api', owner: { login: 'acme' } } },
                ],
              },
            },
          },
        },
      }),
    );
    const client = new OctokitGitHubClient('tok', { fetch: fn });
    await expect(client.getClosingIssues(REPO, 1)).resolves.toEqual([{ owner: 'acme', repo: 'api', number: 4 }]);
  });

  it.each([
    ['missing pullRequest', { repository: {} }],
    ['null pullRequest', { repository: { pullRequest: null } }],
    ['missing repository', {}],
    ['missing nodes', { repository: { pullRequest: { closingIssuesReferences: {} } } }],
  ])('returns [] for %s', async (_label, data) => {
    const { fn } = stubFetch(() => json({ data }));
    const client = new OctokitGitHubClient('tok', { fetch: fn });
    await expect(client.getClosingIssues(REPO, 1)).resolves.toEqual([]);
  });
});

describe('OctokitGitHubClient.getContent (repos.getContent, raw)', () => {
  it('requests the raw media type at the given ref and returns the file text', async () => {
    const { fn, calls } = stubFetch(
      () => new Response('# Spec\nbody\n', { status: 200, headers: { 'content-type': 'text/plain; charset=utf-8' } }),
    );
    const client = new OctokitGitHubClient('tok', { fetch: fn });

    const text = await client.getContent(REPO, 'abc1234', 'specs/a.md');

    expect(text).toBe('# Spec\nbody\n');
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toContain('/repos/acme/api/contents/specs/a.md');
    expect(calls[0]!.url).toContain('ref=abc1234');
    expect(calls[0]!.headers.get('accept')).toBe('application/vnd.github.raw+json');
  });

  it.each([
    ['parent traversal', 'abc1234', '../x'],
    ['embedded traversal', 'abc1234', 'docs/../../user'],
    ['absolute path', 'abc1234', '/abs'],
    ['leading dash', 'abc1234', '-x'],
    ['empty segment', 'abc1234', 'a//b'],
    ['dot segment', 'abc1234', 'a/./b'],
    ['query char', 'abc1234', 'a?b'],
    ['fragment char', 'abc1234', 'a#b'],
    ['pre-encoded dots', 'abc1234', 'a%2e%2e'],
    ['backslash', 'abc1234', 'a\\b'],
    ['NUL byte', 'abc1234', 'a\0b'],
    ['ref with whitespace', 'a b', 'ok.md'],
    ['ref with ..', 'a..b', 'ok.md'],
  ])('rejects without any request: %s', async (_label, ref, path) => {
    const { fn, calls } = stubFetch(() => new Response('x', { status: 200 }));
    const client = new OctokitGitHubClient('tok', { fetch: fn });

    const err = await client.getContent(REPO, ref, path).catch((e: unknown) => e);

    expect(err).toBeInstanceOf(ValidationError);
    expect(calls).toHaveLength(0);
  });

  it.each([
    ['owner with slash', 'ac/me', 'api'],
    ['owner with dots', '..', 'api'],
    ['empty owner', '', 'api'],
    ['repo with slash', 'acme', 'a/b'],
    ['repo dot-dot', 'acme', '..'],
    ['repo with space', 'acme', 'a b'],
  ])('rejects a bad repository without any request: %s', async (_label, owner, repo) => {
    const { fn, calls } = stubFetch(() => new Response('x', { status: 200 }));
    const client = new OctokitGitHubClient('tok', { fetch: fn });

    const err = await client.getContent({ owner, name: repo }, 'abc1234', 'a.md').catch((e: unknown) => e);

    expect(err).toBeInstanceOf(ValidationError);
    expect(calls).toHaveLength(0);
  });

  it('percent-encodes each path segment but keeps "/" literal', async () => {
    const { fn, calls } = stubFetch(() => new Response('ok', { status: 200, headers: { 'content-type': 'text/plain' } }));
    const client = new OctokitGitHubClient('tok', { fetch: fn });

    await client.getContent(REPO, 'abc1234', 'my docs/ünï.md');

    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toContain('/repos/acme/api/contents/my%20docs/%C3%BCn%C3%AF.md');
  });

  it('translates a 404 into ExternalServiceError', async () => {
    const { fn } = stubFetch(() => json({ message: 'Not Found' }, 404));
    const client = new OctokitGitHubClient('tok', { fetch: fn });

    const err = await client.getContent(REPO, 'abc1234', 'nope.md').catch((e: unknown) => e);

    expect(err).toBeInstanceOf(ExternalServiceError);
  });
});

describe('OctokitGitHubClient.listMergedPullsTouching', () => {
  const prJson = (number: number, mergedAt: string | null, login = 'dev') => ({
    number,
    title: `PR ${number}`,
    state: mergedAt ? 'closed' : 'open',
    merged_at: mergedAt,
    user: { login },
  });

  /** commitsByPath: path → shas; pullsBySha: sha → PR json[]. */
  function history(commitsByPath: Record<string, string[]>, pullsBySha: Record<string, unknown[]>) {
    return stubFetch((seen) => {
      const u = new URL(seen.url);
      const pulls = /\/commits\/([^/]+)\/pulls$/.exec(u.pathname);
      if (pulls) return json(pullsBySha[pulls[1]!] ?? []);
      if (u.pathname.endsWith('/commits')) {
        const path = u.searchParams.get('path') ?? '';
        return json((commitsByPath[path] ?? []).map((sha) => ({ sha })));
      }
      return json({ message: 'unexpected' }, 500);
    });
  }

  const commitReqs = (calls: Seen[]) => calls.filter((c) => /\/commits\?/.test(c.url));
  const pullReqs = (calls: Seen[]) => calls.filter((c) => /\/commits\/[^/]+\/pulls/.test(c.url));

  it('looks at only the first 5 paths', async () => {
    const { fn, calls } = history({}, {});
    const client = new OctokitGitHubClient('tok', { fetch: fn });
    const paths = Array.from({ length: 7 }, (_, i) => `src/f${i}.ts`);

    await expect(client.listMergedPullsTouching(REPO, paths)).resolves.toEqual([]);

    const reqs = commitReqs(calls);
    expect(reqs).toHaveLength(5);
    expect(reqs.every((c) => c.url.includes('per_page=10'))).toBe(true);
    expect(reqs.some((c) => c.url.includes('f5.ts'))).toBe(false);
  });

  it('inspects at most 15 unique commit shas', async () => {
    const shas = Array.from({ length: 20 }, (_, i) => `sha${i}`);
    const { fn, calls } = history({ 'a.ts': shas.slice(0, 10), 'b.ts': [...shas.slice(5, 10), ...shas.slice(10, 20)] }, {});
    const client = new OctokitGitHubClient('tok', { fetch: fn });

    await client.listMergedPullsTouching(REPO, ['a.ts', 'b.ts']);

    expect(pullReqs(calls)).toHaveLength(15);
  });

  it('drops unmerged PRs and excludeNumber, aggregates overlap per PR, sorts by mergedAt desc and limits', async () => {
    const { fn } = history(
      { 'a.ts': ['s1', 's2'], 'b.ts': ['s3', 's4'] },
      {
        s1: [prJson(10, '2026-01-01T00:00:00Z')],
        s2: [prJson(11, null)],
        s3: [prJson(10, '2026-01-01T00:00:00Z'), prJson(12, '2026-03-01T00:00:00Z', 'zed')],
        s4: [prJson(13, '2026-02-01T00:00:00Z'), prJson(99, '2026-04-01T00:00:00Z')],
      },
    );
    const client = new OctokitGitHubClient('tok', { fetch: fn });

    const all = await client.listMergedPullsTouching(REPO, ['a.ts', 'b.ts'], { excludeNumber: 99 });
    expect(all.map((p) => p.number)).toEqual([12, 13, 10]);
    expect(all[2]!.filesOverlap.sort()).toEqual(['a.ts', 'b.ts']);
    expect(all[0]).toMatchObject({ title: 'PR 12', author: 'zed', mergedAt: '2026-03-01T00:00:00Z' });

    const limited = await client.listMergedPullsTouching(REPO, ['a.ts', 'b.ts'], { excludeNumber: 99, limit: 2 });
    expect(limited.map((p) => p.number)).toEqual([12, 13]);
  });

  it('with `before`, asks for commits until then and drops PRs merged at or after it', async () => {
    const { fn, calls } = history(
      { 'a.ts': ['s1', 's2'] },
      { s1: [prJson(20, '2026-01-01T00:00:00Z')], s2: [prJson(21, '2026-05-01T00:00:00Z')] },
    );
    const client = new OctokitGitHubClient('tok', { fetch: fn });

    const out = await client.listMergedPullsTouching(REPO, ['a.ts'], { before: '2026-03-01T00:00:00.000Z' });

    expect(commitReqs(calls).every((c) => c.url.includes('until=2026-03-01'))).toBe(true);
    expect(out.map((p) => p.number)).toEqual([20]);
  });

  it('rejects with ExternalServiceError when one commit lookup 404s', async () => {
    const { fn } = stubFetch((seen) =>
      seen.url.includes('/pulls') ? json({ message: 'Not Found' }, 404) : json([{ sha: 's1' }]),
    );
    const client = new OctokitGitHubClient('tok', { fetch: fn });

    const err = await client.listMergedPullsTouching(REPO, ['a.ts']).catch((e: unknown) => e);

    expect(err).toBeInstanceOf(ExternalServiceError);
  });
});
