import { describe, it, expect } from 'vitest';
import { OctokitGitHubClient } from '../src/adapters/github/octokit.js';
import { ExternalServiceError } from '../src/platform/errors.js';

/**
 * Export-to-CI (SPEC-04, T4): the Octokit adapter's CI surface, over a stub
 * `fetch` injected via the constructor (no network).
 */
const REPO = { owner: 'acme', name: 'api' };

interface Seen {
  url: string;
  method: string;
  body: string | undefined;
}

function stubFetch(respond: (seen: Seen) => Response) {
  const calls: Seen[] = [];
  const fn = (async (input: unknown, init?: RequestInit) => {
    const url =
      typeof input === 'string' ? input : input instanceof URL ? input.toString() : (input as Request).url;
    const seen: Seen = {
      // Octokit percent-encodes the slashes inside `ref` path params.
      url: decodeURIComponent(url),
      method: (init?.method ?? 'GET').toUpperCase(),
      body: typeof init?.body === 'string' ? init.body : undefined,
    };
    calls.push(seen);
    return respond(seen);
  }) as unknown as typeof fetch;
  return { fn, calls };
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('OctokitGitHubClient.commitFiles — branch fallback', () => {
  const payload = {
    branch: 'devdigest/ci',
    base: 'main',
    message: 'add ci',
    files: [{ path: '.github/workflows/a.yml', contents: 'x' }],
  };

  function gitApi(getRefForBranch: () => Response) {
    return stubFetch(({ url, method }) => {
      if (method === 'GET' && url.includes('/git/ref/heads/devdigest/ci')) return getRefForBranch();
      if (method === 'GET' && url.includes('/git/ref/heads/main')) return json({ object: { sha: 'basesha' } });
      if (method === 'GET' && url.includes('/git/commits/')) return json({ tree: { sha: 'treesha' } });
      if (method === 'POST' && url.endsWith('/git/trees')) return json({ sha: 'newtree' });
      if (method === 'POST' && url.endsWith('/git/commits')) return json({ sha: 'newcommit' });
      if (method === 'POST' && url.endsWith('/git/refs')) return json({ ref: 'refs/heads/devdigest/ci' }, 201);
      return json({ message: `unexpected ${method} ${url}` }, 500);
    });
  }

  it('falls back to the base branch and creates the ref when getRef answers 404', async () => {
    const { fn, calls } = gitApi(() => json({ message: 'Not Found' }, 404));
    const client = new OctokitGitHubClient('tok', { fetch: fn });

    const out = await client.commitFiles(REPO, payload);

    expect(out).toEqual({ branch: 'devdigest/ci' });
    expect(calls.some((c) => c.url.includes('/git/ref/heads/main'))).toBe(true);
    const created = calls.find((c) => c.method === 'POST' && c.url.endsWith('/git/refs'));
    expect(created?.body).toContain('refs/heads/devdigest/ci');
    const commit = calls.find((c) => c.method === 'POST' && c.url.endsWith('/git/commits'));
    expect(commit?.body).toContain('basesha');
  });

  it('rethrows a non-404 getRef failure instead of silently branching from base', async () => {
    const { fn, calls } = gitApi(() => json({ message: 'Forbidden' }, 403));
    const client = new OctokitGitHubClient('tok', { fetch: fn });

    const err = await client.commitFiles(REPO, payload).catch((e: unknown) => e);

    expect(err).toBeInstanceOf(ExternalServiceError);
    expect((err as Error).message).toContain('403');

    expect(calls.some((c) => c.url.includes('/git/ref/heads/main'))).toBe(false);
    expect(calls.some((c) => c.method === 'POST')).toBe(false);
  });
});

describe('OctokitGitHubClient.actionsSecretStatus', () => {
  const statusFor = async (status: number) => {
    const { fn, calls } = stubFetch(() =>
      status === 200 ? json({ name: 'OPENROUTER_API_KEY' }) : json({ message: 'nope' }, status),
    );
    const client = new OctokitGitHubClient('tok', { fetch: fn });
    const result = await client.actionsSecretStatus(REPO, 'OPENROUTER_API_KEY');
    return { result, calls };
  };

  it('maps 200 → set, 404 → not_set, 403 → unknown', async () => {
    const ok = await statusFor(200);
    expect(ok.result).toBe('set');
    expect(ok.calls[0]!.url).toContain('/repos/acme/api/actions/secrets/OPENROUTER_API_KEY');

    expect((await statusFor(404)).result).toBe('not_set');
    expect((await statusFor(403)).result).toBe('unknown');
  });
});

describe('OctokitGitHubClient.downloadArtifact — size cap', () => {
  const zip = (bytes: number, headers: Record<string, string> = {}) =>
    new Response(new Uint8Array(bytes), {
      status: 200,
      headers: { 'content-type': 'application/zip', ...headers },
    });

  it('returns the bytes when within maxBytes', async () => {
    const { fn } = stubFetch(() => zip(10));
    const client = new OctokitGitHubClient('tok', { fetch: fn });

    const data = await client.downloadArtifact(REPO, 7, 100);

    expect(data).toBeInstanceOf(Uint8Array);
    expect(data.byteLength).toBe(10);
  });

  it('rejects when content-length declares more than maxBytes', async () => {
    const { fn } = stubFetch(() => zip(10, { 'content-length': '5000' }));
    const client = new OctokitGitHubClient('tok', { fetch: fn });

    await expect(client.downloadArtifact(REPO, 7, 100)).rejects.toThrow(/larger than 100 bytes/);
  });

  it('rejects when the actual body exceeds maxBytes with no content-length', async () => {
    const { fn } = stubFetch(() => zip(500));
    const client = new OctokitGitHubClient('tok', { fetch: fn });

    await expect(client.downloadArtifact(REPO, 7, 100)).rejects.toThrow(/larger than 100 bytes/);
  });
});

describe('OctokitGitHubClient workflow runs and artifacts', () => {
  it('listWorkflowRuns maps run fields and passes the filters', async () => {
    const { fn, calls } = stubFetch(() =>
      json({
        total_count: 2,
        workflow_runs: [
          {
            id: 11,
            head_sha: 'a'.repeat(40),
            conclusion: 'success',
            html_url: 'https://github.com/acme/api/actions/runs/11',
            pull_requests: [{ number: 4 }, { number: 9 }],
            repository: { full_name: 'acme/api' },
            run_started_at: '2026-01-01T00:00:00Z',
          },
          {
            id: 12,
            head_sha: 'b'.repeat(40),
            conclusion: null,
            html_url: 'https://github.com/acme/api/actions/runs/12',
            repository: { full_name: 'acme/api' },
          },
        ],
      }),
    );
    const client = new OctokitGitHubClient('tok', { fetch: fn });

    const runs = await client.listWorkflowRuns(REPO, 'devdigest-review.yml', {
      event: 'pull_request',
      status: 'completed',
      perPage: 20,
    });

    expect(runs).toEqual([
      {
        id: 11,
        headSha: 'a'.repeat(40),
        conclusion: 'success',
        htmlUrl: 'https://github.com/acme/api/actions/runs/11',
        prNumbers: [4, 9],
        repositoryFullName: 'acme/api',
        startedAt: '2026-01-01T00:00:00Z',
      },
      {
        id: 12,
        headSha: 'b'.repeat(40),
        conclusion: null,
        htmlUrl: 'https://github.com/acme/api/actions/runs/12',
        prNumbers: [],
        repositoryFullName: 'acme/api',
        startedAt: null,
      },
    ]);
    const url = calls[0]!.url;
    expect(url).toContain('/actions/workflows/devdigest-review.yml/runs');
    expect(url).toContain('event=pull_request');
    expect(url).toContain('status=completed');
    expect(url).toContain('per_page=20');
  });

  it('listRunArtifacts maps artifact fields', async () => {
    const { fn, calls } = stubFetch(() =>
      json({
        total_count: 1,
        artifacts: [{ id: 5, name: 'devdigest-result', size_in_bytes: 321, expired: true }],
      }),
    );
    const client = new OctokitGitHubClient('tok', { fetch: fn });

    const out = await client.listRunArtifacts(REPO, 11);

    expect(out).toEqual([{ id: 5, name: 'devdigest-result', sizeInBytes: 321, expired: true }]);
    expect(calls[0]!.url).toContain('/actions/runs/11/artifacts');
  });
});
