import { describe, it, expect, vi, afterEach } from 'vitest';
import { PrBriefRecord } from '@devdigest/shared';
import type { PrBriefResponse } from '@devdigest/shared';
import { LlmTimeoutError, StructuredOutputError } from '@devdigest/reviewer-core';
import { MockLLMProvider } from '../src/adapters/mocks.js';
import { ConfigError, NotFoundError } from '../src/platform/errors.js';
import { resolveFeatureModel } from '../src/modules/settings/feature-models.js';
import { BriefService } from '../src/modules/brief/service.js';
import { BriefGenerationError } from '../src/modules/brief/errors.js';
import {
  ANSWER,
  GatedLLM,
  HangingLLM,
  MARK,
  PR_ID,
  WS,
  capture,
  detail,
  makeBriefDeps,
  structuredCalls,
} from './helpers/brief.js';

/**
 * SPEC-02 T6 [TDD] — BriefService over in-memory fakes of its ports + MockLLMProvider.
 * Plan: T6 and amendments 1 (isGenerating), 2 (timeout guard), 5 (GET order), 10 (one log line per generation).
 *
 * ASSUMED API (src/modules/brief/service.ts, errors.ts, ports.ts):
 *   new BriefService(deps: BriefDeps)                     // deps shape: test/helpers/brief.ts
 *   get(workspaceId, prId, log?)      -> Promise<PrBriefResponse>   // never generates
 *   generate(workspaceId, prId, log?) -> Promise<PrBriefResponse>   // status 'ready'; throws BriefGenerationError
 *   isGenerating(prId)                -> boolean
 *   BriefGenerationError extends AppError: new BriefGenerationError(reason); code 'brief_generation_failed';
 *     statusCode per reason (409 / 422 / 504 / 502 / 502 / 500); details { reason }.
 *   Log: log.info({ prId, provider, model, tokensIn, tokensOut, costUsd, attempts, durationMs,
 *                   sections: [{id, tokens}], truncated: string[], dropped, reason?, abandonedCallPending? }, 'llm_call: risk_brief')
 */

afterEach(() => {
  vi.useRealTimers();
});

const flush = async () => {
  for (let i = 0; i < 50; i++) await Promise.resolve();
};

const sent = (llm: MockLLMProvider) => {
  const req = structuredCalls(llm)[0]!.req as { messages: { role: string; content: string }[]; model: string; schemaName: string; timeoutMs?: number };
  return { req, system: req.messages.find((m) => m.role === 'system')!.content, user: req.messages.find((m) => m.role === 'user')!.content };
};

describe('BriefService.get (AC-24, AC-52, AC-53, AC-55)', () => {
  it('no row → none with no brief; the model is never called, nothing is stored', async () => {
    const { deps, state } = makeBriefDeps();
    const service = new BriefService(deps);
    expect(await service.get(WS, PR_ID)).toEqual({ status: 'none', brief: null });
    expect(structuredCalls(state.llm)).toHaveLength(0);
    expect(state.store.saves).toBe(0);
  });

  it('a PR outside the workspace is a 404 for get and generate, with 0 model calls', async () => {
    const { deps, state } = makeBriefDeps();
    const service = new BriefService(deps);
    await expect(service.get('other-ws', PR_ID)).rejects.toBeInstanceOf(NotFoundError);
    await expect(service.generate('other-ws', PR_ID, capture().logger)).rejects.toBeInstanceOf(NotFoundError);
    expect(structuredCalls(state.llm)).toHaveLength(0);
  });

  it('a stored row that fails the contract → none + one warn, no model call (AC-52)', async () => {
    const { deps, state } = makeBriefDeps();
    state.store.rows.set(PR_ID, { summary: 'written by an older contract', risks: [] });
    const { logger, entries } = capture();
    const res = await new BriefService(deps).get(WS, PR_ID, logger);
    expect(res).toEqual({ status: 'none', brief: null });
    expect(entries.filter((e) => e.level === 'warn')).toHaveLength(1);
    expect(structuredCalls(state.llm)).toHaveLength(0);
  });

  it('ready at the same head SHA, stale after the PR head moved (same content); get never generates', async () => {
    const { deps, state } = makeBriefDeps();
    const service = new BriefService(deps);
    const generated = await service.generate(WS, PR_ID, capture().logger);
    expect(structuredCalls(state.llm)).toHaveLength(1);

    const ready = await service.get(WS, PR_ID);
    expect(ready.status).toBe('ready');
    expect(ready.brief).toEqual(generated.brief);

    state.pull = { ...state.pull!, headSha: 'sha-moved' };
    const stale = await service.get(WS, PR_ID);
    expect(stale.status).toBe('stale');
    expect(stale.brief).toEqual(generated.brief);
    expect(stale.brief!.head_sha).toBe('sha-new');

    expect(structuredCalls(state.llm)).toHaveLength(1); // AC-55: only the explicit generate called the model
  });

  it('generation in flight + invalid stored row → generating with brief null + one warn log', async () => {
    const llm = new GatedLLM('openai', { structuredBySchema: { PrBriefAnswer: ANSWER } });
    const { deps, state } = makeBriefDeps({ llm });
    state.store.rows.set(PR_ID, { not: 'a brief' });
    const service = new BriefService(deps);
    const pending = service.generate(WS, PR_ID, capture().logger);
    await vi.waitFor(() => expect(llm.started).toBe(1));

    const { logger, entries } = capture();
    expect(await service.get(WS, PR_ID, logger)).toEqual({ status: 'generating', brief: null });
    expect(entries.filter((e) => e.level === 'warn')).toHaveLength(1);

    llm.release();
    await pending;
  });
});

describe('BriefService.generate: one call, model from settings, stored record (AC-25…AC-28, AC-35, AC-71)', () => {
  it('makes exactly one structured call (default risk_brief model), validates and stores a full record', async () => {
    const { deps, state } = makeBriefDeps();
    const res = await new BriefService(deps).generate(WS, PR_ID, capture().logger);

    const expected = await resolveFeatureModel({ list: async () => [] }, WS, 'risk_brief');
    expect(structuredCalls(state.llm)).toHaveLength(1);
    const { req } = sent(state.llm);
    expect(req.schemaName).toBe('PrBriefAnswer');
    expect(req.model).toBe(expected.model);
    expect(req.timeoutMs).toBe(60_000);
    expect(state.providers).toEqual([expected.provider]);

    expect(res.status).toBe('ready');
    const brief = PrBriefRecord.parse(res.brief);
    expect(brief).toMatchObject({
      head_sha: 'sha-new',
      generated_at: '2026-12-10T10:00:00.000Z',
      provider: expected.provider,
      model: expected.model,
      tokens_in: 100,
      tokens_out: 50,
      cost_usd: 0.001,
      spec_paths: ['specs/rate-limit.md'],
    });
    expect(brief.summary).toBe(ANSWER.summary);
    // validated: the invented ref is gone, `./` normalised, the caller of nothing stays out
    expect(brief.risks.risks[0]!.file_refs).toEqual(['src/limiter.ts:10', 'src/limiter.ts:20-25']);
    expect(brief.dropped).toEqual({ risks: 0, risk_refs: 1, review_focus: 0 });
    expect(brief.review_focus).toEqual(ANSWER.review_focus);
    expect(brief.intent).toMatchObject({ in_scope: ['limiter middleware'] });
    expect(brief.blast).not.toBeNull();
    // one status per input, each with a token count
    expect(brief.inputs.map((i) => i.input).sort()).toEqual(
      ['blast_radius', 'description', 'diff_stats', 'intent', 'linked_issue', 'project_context', 'title'].sort(),
    );
    expect(brief.inputs.every((i) => i.status === 'used' && typeof i.tokens === 'number')).toBe(true);

    expect(state.store.saves).toBe(1);
    expect(state.store.rows.get(PR_ID)).toEqual(brief);
  });

  it('a workspace override of risk_brief wins over the default (no model name is fixed in the feature)', async () => {
    const { deps, state } = makeBriefDeps({
      settingsRows: [{ key: 'feature_models', value: { risk_brief: { provider: 'anthropic', model: 'claude-override-1' } } }],
    });
    const res = await new BriefService(deps).generate(WS, PR_ID, capture().logger);
    expect(state.providers).toEqual(['anthropic']);
    expect(sent(state.llm).req.model).toBe('claude-override-1');
    expect(res.brief).toMatchObject({ provider: 'anthropic', model: 'claude-override-1' });
  });

  it('an unknown cost stays null in the record (no invented price)', async () => {
    const llm = new MockLLMProvider('openai', { structuredBySchema: { PrBriefAnswer: ANSWER } });
    const real = llm.completeStructured.bind(llm);
    llm.completeStructured = async (req) => ({ ...(await real(req)), costUsd: null });
    const { deps } = makeBriefDeps({ llm });
    const res = await new BriefService(deps).generate(WS, PR_ID, capture().logger);
    expect(res.brief!.cost_usd).toBeNull();
  });

  it('the prompt carries the facts as fenced sections and never a hunk header, added or context line (AC-32, AC-41)', async () => {
    const { deps, state } = makeBriefDeps();
    await new BriefService(deps).generate(WS, PR_ID, capture().logger);
    const { system, user } = sent(state.llm);
    for (const m of [MARK.title, MARK.body, MARK.issueTitle, MARK.issueBody, MARK.intent, MARK.doc]) {
      expect(user, m).toContain(m);
      expect(system, m).not.toContain(m);
    }
    expect(user).toContain('<untrusted source="source:title">');
    const all = `${system}\n${user}`;
    for (const forbidden of ['@@', MARK.hunkCtx, MARK.addedLine, MARK.contextLine]) expect(all, forbidden).not.toContain(forbidden);
    // changed files are listed by path
    expect(user).toContain('src/limiter.ts');
  });

  it('missing inputs are recorded with their reason, left out of the brief, and named in the system message', async () => {
    const { deps } = makeBriefDeps({
      intent: async () => ({ status: 'none' }),
      blast: async () => {
        throw new Error('index down');
      },
    });
    const res = await new BriefService(deps).generate(WS, PR_ID, capture().logger);
    const brief = res.brief!;
    expect(brief.intent).toBeNull();
    expect(brief.blast).toBeNull();
    const byInput = (n: string) => brief.inputs.find((i) => i.input === n)!;
    expect(byInput('intent')).toMatchObject({ status: 'missing', reason: 'not_derived' });
    expect(byInput('blast_radius')).toMatchObject({ status: 'missing', reason: 'unavailable' });
    expect(byInput('title').status).toBe('used');
  });

  it('project context: two agents b, a sharing a doc → a\'s docs first, the shared path once; spec_paths lists what was sent', async () => {
    const { deps, state } = makeBriefDeps({
      agents: [
        { id: 'agent-b', name: 'b-agent' },
        { id: 'agent-a', name: 'a-agent' },
      ],
      docs: {
        'agent-b': { 'shared.md': 'B copy', 'b-only.md': 'b text' },
        'agent-a': { 'a-only.md': 'a text', 'shared.md': 'A copy' },
      },
    });
    const res = await new BriefService(deps).generate(WS, PR_ID, capture().logger);
    const { user } = sent(state.llm);
    const at = (p: string) => user.indexOf(`source:doc:${p}`);
    expect(at('a-only.md')).toBeGreaterThan(-1);
    expect(at('a-only.md')).toBeLessThan(at('shared.md'));
    expect(at('shared.md')).toBeLessThan(at('b-only.md'));
    expect(user.split('source:doc:shared.md').length - 1).toBe(1);
    expect(res.brief!.spec_paths).toEqual(['a-only.md', 'shared.md', 'b-only.md']);
  });

  it('input too large → 422 input_too_large, 0 model calls, the stored brief is unchanged', async () => {
    const { deps, state } = makeBriefDeps({ detail: detail({ title: 'word '.repeat(40_000) }) });
    const before = { marker: 'previous brief row' };
    state.store.rows.set(PR_ID, before);
    const err = await new BriefService(deps).generate(WS, PR_ID, capture().logger).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(BriefGenerationError);
    expect(err).toMatchObject({ statusCode: 422, details: { reason: 'input_too_large' } });
    expect(structuredCalls(state.llm)).toHaveLength(0);
    expect(state.store.rows.get(PR_ID)).toBe(before);
    expect(state.store.saves).toBe(0);
  });
});

describe('BriefService.generate: concurrency (AC-59, AC-60)', () => {
  it('two concurrent generates make ONE call and return the same result; get reports generating with the previous brief', async () => {
    const { deps, state } = makeBriefDeps();
    const service = new BriefService(deps);
    const previous = (await service.generate(WS, PR_ID, capture().logger)).brief!;

    const gated = new GatedLLM('openai', { structuredBySchema: { PrBriefAnswer: ANSWER } });
    state.llm = gated;
    const first = service.generate(WS, PR_ID, capture().logger);
    const second = service.generate(WS, PR_ID, capture().logger);
    await vi.waitFor(() => expect(gated.started).toBe(1));

    expect(service.isGenerating(PR_ID)).toBe(true);
    expect(await service.get(WS, PR_ID)).toEqual({ status: 'generating', brief: previous });

    gated.release();
    const [a, b] = await Promise.all([first, second]);
    expect(gated.started).toBe(1);
    expect(structuredCalls(gated)).toHaveLength(1);
    expect(a).toEqual(b);
    expect(a.status).toBe('ready');
    expect(service.isGenerating(PR_ID)).toBe(false);
    expect((await service.get(WS, PR_ID)).status).toBe('ready');
  });
});

describe('BriefService.generate: failures leave the store untouched (AC-42, AC-64, AC-70)', () => {
  const cases: [string, (s: ReturnType<typeof makeBriefDeps>) => void, string, number][] = [
    [
      'no key for the provider (llm factory throws ConfigError)',
      (s) => {
        s.state.llmError = new ConfigError('OPENAI_API_KEY is not configured');
      },
      'no_provider_key',
      409,
    ],
    [
      'a ConfigError from the call',
      (s) => {
        s.state.llm.completeStructured = async () => {
          throw new ConfigError('key rejected');
        };
      },
      'no_provider_key',
      409,
    ],
    [
      'a StructuredOutputError (answer still invalid after the provider repair attempts)',
      (s) => {
        s.state.llm.completeStructured = async () => {
          throw new StructuredOutputError('bad model output');
        };
      },
      'invalid_output',
      502,
    ],
    [
      'an LlmTimeoutError from the provider',
      (s) => {
        s.state.llm.completeStructured = async () => {
          throw new LlmTimeoutError('provider timed out');
        };
      },
      'timeout',
      504,
    ],
    [
      'any other provider error',
      (s) => {
        s.state.llm.completeStructured = async () => {
          throw new Error('upstream 503');
        };
      },
      'provider_error',
      502,
    ],
    [
      'the store failing to save',
      (s) => {
        s.state.store.save = async () => {
          throw new Error('connection terminated');
        };
      },
      'internal',
      500,
    ],
  ];

  it.each(cases)('%s → reason %s (HTTP %i), store unchanged', async (_name, arrange, reason, status) => {
    const fixture = makeBriefDeps();
    const previous = { marker: 'previous brief row' };
    fixture.state.store.rows.set(PR_ID, previous);
    arrange(fixture);
    const savesBefore = fixture.state.store.saves;

    const err = await new BriefService(fixture.deps).generate(WS, PR_ID, capture().logger).catch((e: unknown) => e);

    expect(err).toBeInstanceOf(BriefGenerationError);
    expect(err).toMatchObject({ code: 'brief_generation_failed', statusCode: status, details: { reason } });
    expect(fixture.state.store.rows.get(PR_ID)).toBe(previous);
    expect(fixture.state.store.saves).toBe(savesBefore);
  });

  it('an LLM that never answers: the request fails with timeout after 60 s of waiting', async () => {
    vi.useFakeTimers();
    const llm = new HangingLLM('openai', { structuredBySchema: { PrBriefAnswer: ANSWER } });
    const { deps, state } = makeBriefDeps({ llm });
    const outcome = new BriefService(deps).generate(WS, PR_ID, capture().logger).catch((e: unknown) => e);
    await flush();
    expect(llm.started).toBe(1);

    await vi.advanceTimersByTimeAsync(59_000);
    await flush();
    let settled = false;
    void outcome.then(() => (settled = true));
    await flush();
    expect(settled).toBe(false);

    await vi.advanceTimersByTimeAsync(1_000);
    const err = await outcome;
    expect(err).toBeInstanceOf(BriefGenerationError);
    expect(err).toMatchObject({ statusCode: 504, details: { reason: 'timeout' } });
    expect(state.store.saves).toBe(0);
  });

  it('timeout then immediate retry → retry rejects `timeout` with no second provider call; after the first call settles, a retry makes call #2; the late result is not stored', async () => {
    vi.useFakeTimers();
    const llm = new HangingLLM('openai', { structuredBySchema: { PrBriefAnswer: ANSWER } });
    const { deps, state } = makeBriefDeps({ llm });
    const service = new BriefService(deps);

    const first = service.generate(WS, PR_ID, capture().logger).catch((e: unknown) => e);
    await flush();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(await first).toMatchObject({ details: { reason: 'timeout' } });
    expect(llm.started).toBe(1);

    // the provider call is still running: a retry is refused at once, no second paid call
    const guarded = capture();
    const retry = await service.generate(WS, PR_ID, guarded.logger).catch((e: unknown) => e);
    expect(retry).toBeInstanceOf(BriefGenerationError);
    expect(retry).toMatchObject({ statusCode: 504, details: { reason: 'timeout' } });
    expect(llm.started).toBe(1);
    expect(state.store.saves).toBe(0);
    const [line] = guarded.llmCalls();
    expect(guarded.llmCalls()).toHaveLength(1);
    expect(line!.obj).toMatchObject({ reason: 'timeout', abandonedCallPending: true });
    // while the guard holds GET reports the stored state, not `generating`
    expect(await service.get(WS, PR_ID)).toEqual({ status: 'none', brief: null });
    expect(service.isGenerating(PR_ID)).toBe(false);

    // the abandoned call finishes: its late result is dropped, and the guard lifts
    llm.settle();
    await flush();
    expect(state.store.saves).toBe(0);
    expect(state.store.rows.has(PR_ID)).toBe(false);

    const again = await service.generate(WS, PR_ID, capture().logger);
    expect(again.status).toBe('ready');
    expect(llm.started).toBe(2);
    expect(state.store.saves).toBe(1);
  });
});

describe('BriefService.generate: exactly one `llm_call: risk_brief` per generation (AC-71, AC-72)', () => {
  type Arrange = (s: ReturnType<typeof makeBriefDeps>) => void;
  const rows: [string, Arrange | 'timeout' | 'guard', string | undefined, boolean][] = [
    ['success', () => {}, undefined, true],
    [
      'no_provider_key (before the call)',
      (s) => {
        s.state.llmError = new ConfigError('OPENAI_API_KEY is not configured');
      },
      'no_provider_key',
      false,
    ],
    ['input_too_large (before the call)', (s) => (s.state.detail = detail({ title: 'word '.repeat(40_000) })), 'input_too_large', false],
    [
      'invalid_output',
      (s) => {
        s.state.llm.completeStructured = async () => {
          throw new StructuredOutputError('bad');
        };
      },
      'invalid_output',
      true,
    ],
    [
      'provider_error',
      (s) => {
        s.state.llm.completeStructured = async () => {
          throw new Error('upstream 503');
        };
      },
      'provider_error',
      true,
    ],
    ['timeout', 'timeout', 'timeout', true],
    ['the guard rejection of a retry after a timeout', 'guard', 'timeout', true],
  ];

  it.each(rows)('%s → count === 1 and reason %s', async (_name, arrange, reason) => {
    const log = capture();
    let service: BriefService;
    const run = async (): Promise<unknown> => {
      const fixture = makeBriefDeps(arrange === 'timeout' || arrange === 'guard' ? { llm: new HangingLLM('openai', { structuredBySchema: { PrBriefAnswer: ANSWER } }) } : {});
      service = new BriefService(fixture.deps);
      if (typeof arrange === 'function') {
        arrange(fixture);
        return service.generate(WS, PR_ID, log.logger).catch((e: unknown) => e);
      }
      vi.useFakeTimers();
      const first = service.generate(WS, PR_ID, arrange === 'guard' ? capture().logger : log.logger).catch((e: unknown) => e);
      await flush();
      await vi.advanceTimersByTimeAsync(60_000);
      await first;
      if (arrange === 'timeout') return first;
      return service.generate(WS, PR_ID, log.logger).catch((e: unknown) => e);
    };
    await run();

    const lines = log.llmCalls();
    expect(lines).toHaveLength(1);
    expect(lines[0]!.obj.reason).toBe(reason);
    expect(lines[0]!.obj.prId).toBe(PR_ID);
    expect(typeof lines[0]!.obj.durationMs).toBe('number');
  });

  it('success: the line has provider, model, tokens, cost, attempts, per-section tokens, truncated and dropped counts', async () => {
    const { deps, state } = makeBriefDeps();
    const log = capture();
    await new BriefService(deps).generate(WS, PR_ID, log.logger);
    const o = log.llmCalls()[0]!.obj as Record<string, unknown> & {
      sections: { id: string; tokens: number }[];
    };
    const expected = await resolveFeatureModel({ list: async () => [] }, WS, 'risk_brief');
    expect(o).toMatchObject({
      prId: PR_ID,
      provider: expected.provider,
      model: expected.model,
      tokensIn: 100,
      tokensOut: 50,
      costUsd: 0.001,
      attempts: 1,
      truncated: [],
      dropped: { risks: 0, risk_refs: 1, review_focus: 0 },
    });
    expect(o.reason).toBeUndefined();
    expect(o.sections.map((s) => s.id)).toEqual(expect.arrayContaining(['title', 'description', 'diff_stats']));
    for (const s of o.sections) expect(s.tokens, s.id).toBeGreaterThan(0);
    expect(structuredCalls(state.llm)).toHaveLength(1);
  });

  it('two joined requests produce one line in total', async () => {
    const llm = new GatedLLM('openai', { structuredBySchema: { PrBriefAnswer: ANSWER } });
    const { deps } = makeBriefDeps({ llm });
    const service = new BriefService(deps);
    const log = capture();
    const first = service.generate(WS, PR_ID, log.logger);
    const second = service.generate(WS, PR_ID, log.logger);
    await vi.waitFor(() => expect(llm.started).toBe(1));
    llm.release();
    await Promise.all([first, second]);
    expect(log.llmCalls()).toHaveLength(1);
  });

  it('no PR, issue, document or answer text and no API key in any log entry, on success or failure (AC-72)', async () => {
    const texts = [MARK.title, MARK.body, MARK.issueTitle, MARK.issueBody, MARK.intent, MARK.doc, MARK.answer, MARK.key, MARK.addedLine, MARK.hunkCtx];

    const ok = makeBriefDeps();
    const okLog = capture();
    await new BriefService(ok.deps).generate(WS, PR_ID, okLog.logger);
    expect(JSON.stringify(okLog.entries)).toContain('llm_call: risk_brief'); // the log is not just empty
    for (const t of texts) expect(JSON.stringify(okLog.entries), t).not.toContain(t);

    const bad = makeBriefDeps();
    bad.state.llm.completeStructured = async () => {
      throw new Error(`401 for ${MARK.key} while reading ${MARK.title} ${MARK.answer} ${MARK.body}`);
    };
    const badLog = capture();
    await new BriefService(bad.deps).generate(WS, PR_ID, badLog.logger).catch(() => undefined);
    expect(badLog.llmCalls()).toHaveLength(1);
    for (const t of texts) expect(JSON.stringify(badLog.entries), t).not.toContain(t);
  });
});

/** The mock returns the fixture only for the schema name: a guard that the helper wiring is right. */
describe('brief test wiring', () => {
  it('MockLLMProvider serves PrBriefAnswer', async () => {
    const res: PrBriefResponse = await new BriefService(makeBriefDeps().deps).generate(WS, PR_ID, capture().logger);
    expect(res.brief?.summary).toBe(ANSWER.summary);
  });
});
