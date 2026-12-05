import { afterEach, describe, expect, it } from 'vitest';
import { runAgentOnPr } from '../src/tools/run-agent-on-pr.js';
import {
  agents,
  AGENT_ID,
  finding,
  PR_ID,
  pull,
  repos,
  review,
  runSummary,
  RUN_ID,
} from './helpers/fixtures.js';
import { silentStream, sseStream, stubApi, stubApiDown, type Routes, type StubApi } from './helpers/stub-api.js';

let api: StubApi | undefined;
let down: ReturnType<typeof stubApiDown> | undefined;
afterEach(() => {
  api?.restore();
  down?.restore();
  api = undefined;
  down = undefined;
});

const started = { pr_id: PR_ID, runs: [{ run_id: RUN_ID, agent_id: AGENT_ID, agent_name: 'Security Reviewer' }] };

/**
 * `wait_seconds` below the schema minimum is deliberate in the timeout tests:
 * the handler takes a plain number, and 0 makes the deadline expire at once
 * instead of making the suite sit through the real 10 s floor. The floor itself
 * is asserted separately, against the schema.
 */
const baseRoutes = (over: Routes = {}): Routes => ({
  'GET /agents': { json: agents },
  'GET /repos': { json: repos },
  'GET /repos/:id/pulls/:number': { json: pull },
  'POST /pulls/:id/review': { json: started },
  'GET /pulls/:id/runs': { json: [runSummary()] },
  'GET /runs/:id/events': { stream: sseStream([]) },
  'GET /runs/:id/review': { json: review() },
  ...over,
});

const call = (over: Partial<Parameters<typeof runAgentOnPr.run>[0]> = {}) =>
  runAgentOnPr.run(
    { repo: 'acme/payments-api', pr: 482, agent: 'Security Reviewer', wait_seconds: 30, ...over },
    api!.deps,
  );

describe('run_agent_on_pr happy path', () => {
  it('starts the run, waits, and returns the findings in one call', async () => {
    api = stubApi(baseRoutes());
    const res = await call();
    expect(res.isError).toBeUndefined();
    const data = res.structuredContent as Record<string, unknown>;
    expect(data).toMatchObject({
      run_id: RUN_ID,
      repo: 'acme/payments-api',
      pr: 482,
      status: 'done',
      verdict: 'request_changes',
      agent: 'Security Reviewer',
      findings_count: 1,
      cost_usd: 0.12,
      duration_ms: 41_000,
    });
    expect(api.calls).toContain('POST /pulls/' + PR_ID + '/review');
  });

  it('posts the resolved agent id, not the name it was given', async () => {
    api = stubApi(baseRoutes());
    await call({ agent: 'security reviewer' });
    const post = api.requests.find((r) => r.method === 'POST');
    expect(post?.body).toEqual({ agentId: AGENT_ID });
  });

  it('returns concise findings — the detail lives in get_findings', async () => {
    api = stubApi(
      baseRoutes({
        'GET /runs/:id/review': { json: review({ findings: [finding({ rationale: 'r'.repeat(900) })] }) },
      }),
    );
    const res = await call();
    const data = res.structuredContent as { findings: { rationale: string; id?: string }[] };
    expect(data.findings[0]!.rationale).toMatch(/truncated\)$/);
    expect(data.findings[0]!.id).toBeUndefined();
  });

  it('skips the event stream entirely when the run is already finished', async () => {
    api = stubApi(baseRoutes());
    await call();
    expect(api.calls.filter((c) => c.endsWith('/events'))).toHaveLength(0);
  });

  it('follows the stream, then confirms the status from the API', async () => {
    let polls = 0;
    api = stubApi(
      baseRoutes({
        'GET /pulls/:id/runs': () => {
          polls += 1;
          return { json: [runSummary({ status: polls === 1 ? 'running' : 'done' })] };
        },
        'GET /runs/:id/events': { stream: sseStream(['event: log\ndata: {"line":"working"}\n\n']) },
      }),
    );
    const res = await call();
    expect(res.isError).toBeUndefined();
    expect(api.calls.filter((c) => c.endsWith('/events'))).toHaveLength(1);
    expect(polls).toBeGreaterThanOrEqual(2);
  });

  it('falls back to polling when the event stream cannot be opened', async () => {
    let polls = 0;
    api = stubApi(
      baseRoutes({
        'GET /runs/:id/events': { status: 503, json: { error: { message: 'no bus' } } },
        'GET /pulls/:id/runs': () => {
          polls += 1;
          return { json: [runSummary({ status: polls < 2 ? 'running' : 'done' })] };
        },
      }),
    );
    const res = await call();
    expect(res.isError).toBeUndefined();
    expect((res.structuredContent as { status: string }).status).toBe('done');
  });

  it('checks the status when the stream goes quiet, without waiting for it to end', async () => {
    let polls = 0;
    api = stubApi(
      baseRoutes({
        'GET /runs/:id/events': { stream: silentStream() },
        'GET /pulls/:id/runs': () => {
          polls += 1;
          return { json: [runSummary({ status: polls < 2 ? 'running' : 'done' })] };
        },
      }),
      { stallMs: 20 },
    );
    const res = await call();
    expect(res.isError).toBeUndefined();
    expect((res.structuredContent as { status: string }).status).toBe('done');
  });
});

describe('run_agent_on_pr when the run does not succeed', () => {
  it('hands back the run_id on timeout and warns against starting another run', async () => {
    api = stubApi(baseRoutes({ 'GET /pulls/:id/runs': { json: [runSummary({ status: 'running' })] } }));
    const res = await call({ wait_seconds: 0 });
    expect(res.isError).toBe(true);
    const text = res.content[0]!.text;
    expect(text).toContain(RUN_ID);
    expect(text).toContain('get_findings');
    expect(text).toMatch(/has NOT failed/);
    expect(text).toMatch(/charge for the same work twice/);
    // It must not have tried to read a review that does not exist yet.
    expect(api.calls.some((c) => c.endsWith('/review') && c.startsWith('GET'))).toBe(false);
  });

  it('reports a failed run with the error the executor recorded', async () => {
    api = stubApi(
      baseRoutes({
        'GET /pulls/:id/runs': { json: [runSummary({ status: 'failed', error: 'diff too large' })] },
      }),
    );
    const res = await call();
    expect(res.isError).toBe(true);
    expect(res.content[0]!.text).toMatch(/ended as "failed": diff too large/);
  });

  it('reports a cancelled run as cancelled, not as a failure of this tool', async () => {
    api = stubApi(baseRoutes({ 'GET /pulls/:id/runs': { json: [runSummary({ status: 'cancelled' })] } }));
    const res = await call();
    expect(res.content[0]!.text).toMatch(/ended as "cancelled"/);
  });

  it('refuses to run a disabled agent, and says how to fix it', async () => {
    api = stubApi(baseRoutes());
    const res = await call({ agent: 'Performance Reviewer' });
    expect(res.isError).toBe(true);
    expect(res.content[0]!.text).toMatch(/is disabled and cannot run/);
    expect(api.calls.some((c) => c.startsWith('POST'))).toBe(false);
  });

  it('explains an accepted request that started no run', async () => {
    api = stubApi(baseRoutes({ 'POST /pulls/:id/review': { json: { pr_id: PR_ID, runs: [] } } }));
    const res = await call();
    expect(res.isError).toBe(true);
    expect(res.content[0]!.text).toMatch(/started no run/);
  });

  it('names the dev script when the API is not running', async () => {
    down = stubApiDown();
    const res = await runAgentOnPr.run(
      { repo: 'acme/payments-api', pr: 482, agent: 'Security Reviewer', wait_seconds: 30 },
      down.deps,
    );
    expect(res.isError).toBe(true);
    expect(res.content[0]!.text).toContain('./scripts/dev.sh');
  });

  it('turns the review rate limit into advice, not a bare 429', async () => {
    api = stubApi(baseRoutes({ 'POST /pulls/:id/review': { status: 429, json: { error: { message: 'slow down' } } } }));
    const res = await call();
    expect(res.isError).toBe(true);
    expect(res.content[0]!.text).toMatch(/rate-limiting.*Wait a few seconds/s);
  });
});

describe('run_agent_on_pr contract', () => {
  it('declares itself non-destructive even though it is not read-only', () => {
    expect(runAgentOnPr.config.annotations).toEqual({
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: true,
    });
  });

  it('defaults wait_seconds to 120 and refuses a shorter one', () => {
    const parsed = runAgentOnPr.config.inputSchema.safeParse({
      repo: 'acme/payments-api',
      pr: 482,
      agent: 'Security Reviewer',
    });
    expect(parsed.success && parsed.data.wait_seconds).toBe(120);
    expect(
      runAgentOnPr.config.inputSchema.safeParse({
        repo: 'acme/payments-api',
        pr: 482,
        agent: 'x',
        wait_seconds: 5,
      }).success,
    ).toBe(false);
  });

  it('rejects a uuid where a repository name belongs', () => {
    const parsed = runAgentOnPr.config.inputSchema.safeParse({
      repo: PR_ID,
      pr: 482,
      agent: 'Security Reviewer',
    });
    expect(parsed.success).toBe(false);
  });

  it('warns about cost in the description, where the model will read it', () => {
    expect(runAgentOnPr.config.description).toMatch(/Costs money/);
    expect(runAgentOnPr.config.description).toMatch(/get_findings/);
  });
});
