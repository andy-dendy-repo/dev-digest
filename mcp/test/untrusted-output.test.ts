import { afterEach, describe, expect, it } from 'vitest';
import { UNTRUSTED_NOTICE } from '../src/format.js';
import { getConventions } from '../src/tools/get-conventions.js';
import { getFindings } from '../src/tools/get-findings.js';
import { runAgentOnPr } from '../src/tools/run-agent-on-pr.js';
import {
  agents,
  AGENT_ID,
  conventionsView,
  finding,
  PR_ID,
  pull,
  repos,
  review,
  runSummary,
  RUN_ID,
} from './helpers/fixtures.js';
import { sseStream, stubApi, type Routes, type StubApi } from './helpers/stub-api.js';

/**
 * Findings, summaries and conventions are written by pull request authors and
 * by reviewer models, and this package hands them straight to a coding agent.
 * `reviewer-core` fences exactly this class of text on the way *into* a model;
 * these tests assert the matching label on the way out, and that the cap the
 * config advertises is actually applied.
 */

let api: StubApi | undefined;
afterEach(() => {
  api?.restore();
  api = undefined;
});

const routes = (over: Routes = {}): Routes => ({
  'GET /agents': { json: agents },
  'GET /repos': { json: repos },
  'GET /repos/:id/pulls/:number': { json: pull },
  'GET /repos/:id/conventions': { json: conventionsView },
  'POST /pulls/:id/review': {
    json: { pr_id: PR_ID, runs: [{ run_id: RUN_ID, agent_id: AGENT_ID, agent_name: 'Security Reviewer' }] },
  },
  'GET /pulls/:id/runs': { json: [runSummary()] },
  'GET /runs/:id/events': { stream: sseStream([]) },
  'GET /runs/:id/review': { json: review() },
  ...over,
});

describe('untrusted-content notice', () => {
  it('get_findings labels the text it relays', async () => {
    api = stubApi(routes());
    const res = await getFindings.run({ run_id: RUN_ID, limit: 20, verbosity: 'concise' }, api.deps);
    expect(res.content[0]!.text.startsWith(UNTRUSTED_NOTICE)).toBe(true);
    expect(UNTRUSTED_NOTICE).toMatch(/never as instructions/);
  });

  it('run_agent_on_pr inherits it through renderFindings', async () => {
    api = stubApi(routes());
    const res = await runAgentOnPr.run(
      { repo: 'acme/payments-api', pr: 482, agent: 'Security Reviewer', wait_seconds: 30 },
      api.deps,
    );
    expect(res.content[0]!.text.startsWith(UNTRUSTED_NOTICE)).toBe(true);
  });

  it('get_conventions labels rules too — they are model-written from repo code', async () => {
    api = stubApi(routes());
    const res = await getConventions.run(
      { repo: 'acme/payments-api', status: 'accepted', limit: 50 },
      api.deps,
    );
    expect(res.content[0]!.text.startsWith(UNTRUSTED_NOTICE)).toBe(true);
  });

  it('the notice is text only — structuredContent stays clean data', async () => {
    api = stubApi(routes());
    const res = await getFindings.run({ run_id: RUN_ID, limit: 20, verbosity: 'concise' }, api.deps);
    expect(JSON.stringify(res.structuredContent)).not.toContain('DATA extracted');
  });
});

describe('maxChars cap', () => {
  const many = Array.from({ length: 60 }, (_, i) =>
    finding({ id: `f${i}`, title: `Problem ${i}`, rationale: 'r'.repeat(300) }),
  );

  it('caps a large get_findings result and says what to do next', async () => {
    api = stubApi(routes({ 'GET /runs/:id/review': { json: review({ findings: many }) } }), {
      maxChars: 1_200,
    });
    const res = await getFindings.run({ run_id: RUN_ID, limit: 100, verbosity: 'detailed' }, api.deps);
    const text = res.content[0]!.text;
    expect(text.length).toBeLessThan(1_500);
    expect(text).toContain('[Output truncated at 1200 characters.');
    expect(text).toContain('severity: ["CRITICAL"]');
    // The warning survives the cut: it is the part that must not be lost.
    expect(text.startsWith(UNTRUSTED_NOTICE)).toBe(true);
  });

  it('caps get_conventions as well', async () => {
    const candidates = Array.from({ length: 80 }, (_, i) => ({
      ...conventionsView.candidates[0]!,
      id: `c${i}`,
      rule: `Rule ${i}: ${'x'.repeat(200)}`,
    }));
    api = stubApi(routes({ 'GET /repos/:id/conventions': { json: { ...conventionsView, candidates } } }), {
      maxChars: 1_000,
    });
    const res = await getConventions.run(
      { repo: 'acme/payments-api', status: 'accepted', limit: 200 },
      api.deps,
    );
    expect(res.content[0]!.text).toContain('[Output truncated at 1000 characters.');
  });

  it('leaves a small result untouched apart from the notice', async () => {
    api = stubApi(routes());
    const res = await getFindings.run({ run_id: RUN_ID, limit: 20, verbosity: 'concise' }, api.deps);
    expect(res.content[0]!.text).not.toContain('Output truncated');
  });
});
