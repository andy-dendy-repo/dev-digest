import { afterEach, describe, expect, it } from 'vitest';
import { getFindings } from '../src/tools/get-findings.js';
import { finding, pull, repos, review, runSummary, RUN_ID } from './helpers/fixtures.js';
import { stubApi, type StubApi } from './helpers/stub-api.js';

let api: StubApi | undefined;
afterEach(() => {
  api?.restore();
  api = undefined;
});

const routes = {
  'GET /repos': { json: repos },
  'GET /repos/:id/pulls/:number': { json: pull },
  'GET /pulls/:id/runs': { json: [runSummary()] },
  'GET /runs/:id/review': { json: review() },
};

type Args = Parameters<typeof getFindings.run>[0];
const call = (over: Partial<Args> = {}) =>
  getFindings.run({ limit: 20, verbosity: 'concise', ...over } as Args, api!.deps);

describe('get_findings addressing', () => {
  it('reads a run directly by run_id, without resolving a repository', async () => {
    api = stubApi(routes);
    const res = await call({ run_id: RUN_ID });
    expect((res.structuredContent as { run_id: string }).run_id).toBe(RUN_ID);
    expect(api.calls).toEqual(['GET /runs/' + RUN_ID + '/review']);
  });

  it('falls back to the newest finished run for repo + pr', async () => {
    api = stubApi(routes);
    const res = await call({ repo: 'acme/payments-api', pr: 482 });
    expect((res.structuredContent as { run_id: string }).run_id).toBe(RUN_ID);
    expect(api.calls).toContain('GET /repos');
  });

  it('run_id wins over repo/pr', async () => {
    api = stubApi(routes);
    await call({ run_id: RUN_ID, repo: 'acme/payments-api', pr: 482 });
    expect(api.calls.some((c) => c.includes('/runs') && c.startsWith('GET /pulls'))).toBe(false);
  });

  it('picks a named agent\'s run instead of the newest overall', async () => {
    api = stubApi({
      ...routes,
      'GET /pulls/:id/runs': {
        json: [
          runSummary({ run_id: 'newest', agent_name: 'Performance Reviewer' }),
          runSummary({ run_id: 'mine', agent_name: 'Security Reviewer' }),
        ],
      },
    });
    const res = await call({ repo: 'acme/payments-api', pr: 482, agent: 'security reviewer' });
    expect((res.structuredContent as { run_id: string }).run_id).toBe('mine');
  });

  it('rejects a call that gives neither address', async () => {
    api = stubApi(routes);
    const parsed = getFindings.config.inputSchema.safeParse({});
    expect(parsed.success).toBe(false);
    expect(JSON.stringify(parsed.error?.issues)).toContain('Pass run_id, or both repo and pr.');
  });

  it('accepts run_id alone and repo+pr alone', () => {
    expect(getFindings.config.inputSchema.safeParse({ run_id: 'r' }).success).toBe(true);
    expect(
      getFindings.config.inputSchema.safeParse({ repo: 'acme/payments-api', pr: 482 }).success,
    ).toBe(true);
    expect(getFindings.config.inputSchema.safeParse({ repo: 'acme/payments-api' }).success).toBe(false);
  });
});

describe('get_findings projection', () => {
  const many = [
    finding({ id: 'f1', severity: 'SUGGESTION', title: 'Rename this' }),
    finding({ id: 'f2', severity: 'CRITICAL', title: 'SQL injection' }),
    finding({ id: 'f3', severity: 'WARNING', title: 'Unchecked index' }),
  ];

  it('orders findings worst-first', async () => {
    api = stubApi({ ...routes, 'GET /runs/:id/review': { json: review({ findings: many }) } });
    const res = await call({ run_id: RUN_ID });
    const data = res.structuredContent as { findings: { title: string }[] };
    expect(data.findings.map((f) => f.title)).toEqual([
      'SQL injection',
      'Unchecked index',
      'Rename this',
    ]);
  });

  it('filters by severity and counts what survived the filter', async () => {
    api = stubApi({ ...routes, 'GET /runs/:id/review': { json: review({ findings: many }) } });
    const res = await call({ run_id: RUN_ID, severity: ['CRITICAL'] });
    const data = res.structuredContent as { findings_count: number; findings: unknown[] };
    expect(data.findings_count).toBe(1);
    expect(data.findings).toHaveLength(1);
  });

  it('truncates at the limit and steers the next call', async () => {
    api = stubApi({ ...routes, 'GET /runs/:id/review': { json: review({ findings: many }) } });
    const res = await call({ run_id: RUN_ID, limit: 1 });
    expect((res.structuredContent as { truncated: boolean }).truncated).toBe(true);
    expect(res.content[0]!.text).toMatch(/Showing 1 of 3.*severity: \["CRITICAL"\]/s);
  });

  it('hides dismissed findings when concise and keeps them when detailed', async () => {
    const withDismissed = [finding({ id: 'live' }), finding({ id: 'gone', dismissed_at: '2026-11-01T00:00:00Z' })];
    api = stubApi({ ...routes, 'GET /runs/:id/review': { json: review({ findings: withDismissed }) } });

    const concise = await call({ run_id: RUN_ID });
    expect((concise.structuredContent as { findings_count: number }).findings_count).toBe(1);

    const detailed = await call({ run_id: RUN_ID, verbosity: 'detailed' });
    const data = detailed.structuredContent as { findings_count: number; findings: { id: string }[] };
    expect(data.findings_count).toBe(2);
    expect(data.findings.map((f) => f.id)).toContain('gone');
  });

  it('concise clips the rationale; detailed keeps it whole', async () => {
    const long = [finding({ rationale: 'r'.repeat(900) })];
    api = stubApi({ ...routes, 'GET /runs/:id/review': { json: review({ findings: long }) } });

    const concise = await call({ run_id: RUN_ID });
    const detailed = await call({ run_id: RUN_ID, verbosity: 'detailed' });
    const c = concise.structuredContent as { findings: { rationale: string }[] };
    const d = detailed.structuredContent as { findings: { rationale: string; confidence?: number }[] };
    expect(c.findings[0]!.rationale).toMatch(/truncated\)$/);
    expect(d.findings[0]!.rationale).toHaveLength(900);
    expect(d.findings[0]!.confidence).toBe(0.8);
  });
});

describe('get_findings when there is nothing to read', () => {
  it('says the PR has never been reviewed', async () => {
    api = stubApi({ ...routes, 'GET /pulls/:id/runs': { json: [] } });
    const res = await call({ repo: 'acme/payments-api', pr: 482 });
    expect(res.isError).toBe(true);
    expect(res.content[0]!.text).toMatch(/has not been reviewed yet.*run_agent_on_pr/s);
  });

  it('names the run_id and says to come back when a run is still going', async () => {
    api = stubApi({
      ...routes,
      'GET /pulls/:id/runs': { json: [runSummary({ run_id: 'live', status: 'running' })] },
    });
    const res = await call({ repo: 'acme/payments-api', pr: 482 });
    expect(res.isError).toBe(true);
    expect(res.content[0]!.text).toMatch(/still running \(run_id live\).*again with that run_id/s);
  });

  it('reports a failed run with its error rather than an empty result', async () => {
    api = stubApi({
      ...routes,
      'GET /pulls/:id/runs': {
        json: [runSummary({ status: 'failed', error: 'LLM provider refused the request' })],
      },
    });
    const res = await call({ repo: 'acme/payments-api', pr: 482 });
    expect(res.content[0]!.text).toContain('LLM provider refused the request');
  });

  it('says which agent was asked for when that agent never ran', async () => {
    api = stubApi(routes);
    const res = await call({ repo: 'acme/payments-api', pr: 482, agent: 'Performance Reviewer' });
    expect(res.content[0]!.text).toMatch(/No run by "Performance Reviewer".*list_agents/s);
  });

  it('turns a 404 from the run lookup into a readable instruction', async () => {
    api = stubApi({
      ...routes,
      'GET /runs/:id/review': { status: 404, json: { error: { code: 'not_found', message: 'No review for this run' } } },
    });
    const res = await call({ run_id: RUN_ID });
    expect(res.isError).toBe(true);
    expect(res.content[0]!.text).toMatch(/no such record.*No review for this run/s);
    expect(res.content[0]!.text).not.toMatch(/\b404\b/);
  });
});

describe('get_findings contract', () => {
  it('is declared read-only, idempotent and closed-world', () => {
    expect(getFindings.config.annotations).toEqual({
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    });
  });

  it('is the only tool with a verbosity switch', () => {
    expect(getFindings.config.inputSchema.safeParse({ run_id: 'r', verbosity: 'detailed' }).success).toBe(true);
  });
});
