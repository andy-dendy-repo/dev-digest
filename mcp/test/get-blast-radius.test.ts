import { afterEach, describe, expect, it } from 'vitest';
import { getBlastRadius } from '../src/tools/get-blast-radius.js';
import { TOOLS } from '../src/tools/registry.js';
import { blastRadius, pull, PR_ID, REPO_ID, repos } from './helpers/fixtures.js';
import { stubApi, type StubApi } from './helpers/stub-api.js';

let api: StubApi | undefined;
afterEach(() => api?.restore());

const routes = (blast: unknown = blastRadius()) => ({
  'GET /repos': { json: repos },
  [`GET /repos/${REPO_ID}/pulls/482`]: { json: pull },
  [`GET /pulls/${PR_ID}/blast`]: { json: blast },
});

describe('get_blast_radius', () => {
  it('returns the route body unchanged as structured content, behind repo and pr', async () => {
    api = stubApi(routes());
    const res = await getBlastRadius.run({ repo: 'acme/payments-api', pr: 482 }, api.deps);

    expect(res.isError).toBeFalsy();
    expect(res.structuredContent).toEqual({ repo: 'acme/payments-api', pr: 482, ...blastRadius() });
    expect(api.calls).toEqual(['GET /repos', `GET /repos/${REPO_ID}/pulls/482`, `GET /pulls/${PR_ID}/blast`]);
  });

  it('renders a compact text: totals, callers as file:line, endpoints and crons, untrusted notice', async () => {
    api = stubApi(routes());
    const res = await getBlastRadius.run({ repo: 'acme/payments-api', pr: 482 }, api.deps);
    const text = res.content[0]!.text;

    expect(text).toContain('DATA extracted');
    expect(text).toContain('2 changed symbols · 2 callers · 2 endpoints · 1 cron');
    expect(text).toContain('src/api/public/index.ts:23 (publicRouter)');
    expect(text).toContain('endpoints: GET /api/public/items, POST /api/public/webhooks');
    expect(text).toContain('crons: job:reset-rate-buckets');
    expect(text).toContain('1 other changed symbol(s) have no callers.');
    expect(text).not.toContain('INCOMPLETE');
  });

  it('says why the map is incomplete and what fixes it', async () => {
    api = stubApi(routes(blastRadius({ degraded: true, reason: 'no_data', downstream: [] })));
    const res = await getBlastRadius.run({ repo: 'acme/payments-api', pr: 482 }, api.deps);
    const text = res.content[0]!.text;

    expect(res.isError).toBeFalsy();
    expect(text).toContain('INCOMPLETE (no_data)');
    expect(text).toContain('resync');
    expect(text).toContain('2 changed symbol(s), no downstream callers found.');
  });

  it('names the imported repositories for an unknown repo, without calling blast', async () => {
    api = stubApi(routes());
    const res = await getBlastRadius.run({ repo: 'acme/nope', pr: 482 }, api.deps);

    expect(res.isError).toBe(true);
    expect(res.content[0]!.text).toContain('acme/payments-api');
    expect(api.calls).toEqual(['GET /repos']);
  });

  it('turns an unknown PR number into a next step, not a bare 404', async () => {
    api = stubApi({
      'GET /repos': { json: repos },
      [`GET /repos/${REPO_ID}/pulls/999`]: {
        status: 404,
        json: { error: { code: 'not_found', message: 'Pull request not found' } },
      },
    });
    const res = await getBlastRadius.run({ repo: 'acme/payments-api', pr: 999 }, api.deps);
    const text = res.content[0]!.text;

    expect(res.isError).toBe(true);
    expect(text).toContain('Check the repository name, pull request number');
    expect(text).not.toMatch(/\b404\b/);
  });

  it('is read-only and described by when to call it', () => {
    expect(getBlastRadius.config.annotations.readOnlyHint).toBe(true);
    expect(getBlastRadius.config.annotations.destructiveHint).toBe(false);
    expect(getBlastRadius.config.description).toContain('Call it before reviewing or changing');
    expect(getBlastRadius.config.description.toLowerCase()).not.toContain('not implemented');
  });

  it('keeps its input schema: owner/name and a positive PR number', () => {
    expect(getBlastRadius.config.inputSchema.safeParse({ repo: 'acme/payments-api', pr: 482 }).success).toBe(true);
    expect(getBlastRadius.config.inputSchema.safeParse({ repo: 'acme', pr: 482 }).success).toBe(false);
    expect(getBlastRadius.config.inputSchema.safeParse({ repo: 'acme/payments-api', pr: 0 }).success).toBe(false);
  });

  it('stays registered', () => {
    expect(TOOLS.map((t) => t.name)).toContain('get_blast_radius');
  });
});
