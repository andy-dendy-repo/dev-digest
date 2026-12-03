import { afterEach, describe, expect, it } from 'vitest';
import { getConventions } from '../src/tools/get-conventions.js';
import { conventionsView, repos } from './helpers/fixtures.js';
import { stubApi, type StubApi } from './helpers/stub-api.js';

let api: StubApi | undefined;
afterEach(() => {
  api?.restore();
  api = undefined;
});

const routes = {
  'GET /repos': { json: repos },
  'GET /repos/:id/conventions': { json: conventionsView },
};

const call = (over: Partial<Parameters<typeof getConventions.run>[0]> = {}) =>
  getConventions.run({ repo: 'acme/payments-api', status: 'accepted', limit: 50, ...over }, api!.deps);

describe('get_conventions', () => {
  it('returns accepted rules by default', async () => {
    api = stubApi(routes);
    const res = await call();
    const data = res.structuredContent as { count: number; conventions: { status: string }[] };
    expect(data.count).toBe(2);
    expect(data.conventions.every((c) => c.status === 'accepted')).toBe(true);
  });

  it('drops the evidence snippet, which is what makes the API response large', async () => {
    api = stubApi(routes);
    const res = await call();
    const serialised = JSON.stringify(res);
    expect(serialised).not.toContain('evidence_snippet');
    expect(serialised).not.toContain('x'.repeat(100));
    // …but keeps the pointer a human would follow.
    expect(serialised).toContain('server/src/modules/pulls/repository.ts');
  });

  it('filters by an explicit status', async () => {
    api = stubApi(routes);
    const res = await call({ status: 'rejected' });
    const data = res.structuredContent as { conventions: { rule: string }[] };
    expect(data.conventions).toHaveLength(1);
    expect(data.conventions[0]!.rule).toContain('default exports');
  });

  it('status "all" returns every candidate and still echoes each status', async () => {
    api = stubApi(routes);
    const res = await call({ status: 'all' });
    const data = res.structuredContent as { conventions: { status: string }[] };
    expect(data.conventions).toHaveLength(4);
    expect(new Set(data.conventions.map((c) => c.status))).toEqual(
      new Set(['accepted', 'rejected', 'pending']),
    );
  });

  it('truncates at the limit and says how to widen it', async () => {
    api = stubApi(routes);
    const res = await call({ status: 'all', limit: 2 });
    const data = res.structuredContent as { truncated: boolean; count: number };
    expect(data).toMatchObject({ truncated: true, count: 2 });
    expect(res.content[0]!.text).toContain('Showing 2 of 4. Raise `limit`');
  });

  it('suggests status "all" when the filter matched nothing but candidates exist', async () => {
    api = stubApi({
      ...routes,
      'GET /repos/:id/conventions': {
        json: { ...conventionsView, candidates: [conventionsView.candidates[2]] },
      },
    });
    const res = await call();
    expect(res.isError).toBeUndefined();
    expect(res.content[0]!.text).toMatch(/1 convention candidate\(s\).*status: "all"/s);
  });

  it('tells the user to extract conventions when the repository has none', async () => {
    api = stubApi({
      ...routes,
      'GET /repos/:id/conventions': { json: { last_scan_at: null, candidates: [] } },
    });
    const res = await call();
    expect(res.content[0]!.text).toMatch(/No conventions have been extracted.*Repo → Conventions/s);
  });

  it('never calls the billed extractor', async () => {
    api = stubApi(routes);
    await call();
    expect(api.calls.some((c) => c.startsWith('POST'))).toBe(false);
    expect(api.calls.some((c) => c.includes('extract'))).toBe(false);
  });

  it('reports an unknown repository with the list of known ones', async () => {
    api = stubApi(routes);
    const res = await getConventions.run(
      { repo: 'acme/ghost', status: 'accepted', limit: 50 },
      api.deps,
    );
    expect(res.isError).toBe(true);
    expect(res.content[0]!.text).toContain('acme/payments-api');
  });

  it('is declared read-only and closed-world', () => {
    expect(getConventions.config.annotations).toEqual({
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    });
  });
});
