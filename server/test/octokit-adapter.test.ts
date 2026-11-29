import { describe, it, expect } from 'vitest';
import { OctokitGitHubClient } from '../src/adapters/github/octokit.js';
import { ExternalServiceError } from '../src/platform/errors.js';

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
});

describe('OctokitGitHubClient.getContent (repos.getContent, raw)', () => {
  it('requests the raw media type at the given ref and returns the file text', async () => {
    const { fn, calls } = stubFetch(
      () => new Response('# Spec\nbody\n', { status: 200, headers: { 'content-type': 'text/plain; charset=utf-8' } }),
    );
    const client = new OctokitGitHubClient('tok', { fetch: fn });

    const text = await client.getContent('acme', 'api', 'abc1234', 'specs/a.md');

    expect(text).toBe('# Spec\nbody\n');
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toContain('/repos/acme/api/contents/specs/a.md');
    expect(calls[0]!.url).toContain('ref=abc1234');
    expect(calls[0]!.headers.get('accept')).toBe('application/vnd.github.raw+json');
  });

  it('translates a 404 into ExternalServiceError', async () => {
    const { fn } = stubFetch(() => json({ message: 'Not Found' }, 404));
    const client = new OctokitGitHubClient('tok', { fetch: fn });

    const err = await client.getContent('acme', 'api', 'abc1234', 'nope.md').catch((e: unknown) => e);

    expect(err).toBeInstanceOf(ExternalServiceError);
  });
});
