import { describe, it, expect, vi } from 'vitest';
import type { IntentSource, LLMProvider, PrIntentRecord, RepoRef, StructuredRequest, StructuredResult, IssueMeta } from '@devdigest/shared';
import { PrIntentResponse } from '@devdigest/shared';
import { MockDocFetcher, MockGitClient, MockGitHubClient, MockLLMProvider } from '../src/adapters/mocks.js';
import { z } from 'zod';
import { LlmTimeoutError, StructuredOutputError } from '@devdigest/reviewer-core';
import { ConfigError, ExternalServiceError, NotFoundError } from '../src/platform/errors.js';
import { TimeoutError } from '../src/platform/resilience.js';
import { resolveFeatureModel } from '../src/modules/settings/feature-models.js';
import type { Logger } from '../src/modules/reviews/ports.js';
import { IntentService } from '../src/modules/intent/service.js';
import type {
  ForReviewResult,
  IntentPullContext,
  IntentStore,
  StoredIntent,
} from '../src/modules/intent/ports.js';

/**
 * M3 Step 12 (unit) — IntentService over in-memory fakes of its ports + MockLLMProvider.
 * Spec §5 (storage, stale, in-flight dedupe), §6 (review injection), §9 (observability);
 * plan Step 12 and Decisions.
 *
 * ASSUMED CONTRACT (the implementer may rename, but must tell: these tests pin behaviour, not names)
 *
 * `src/modules/intent/ports.ts`
 *   interface IntentPullContext {            // what the store loads for one PR (pull + repo + pr_files)
 *     id: string; number: number; title: string; body: string | null; headSha: string;
 *     linkedRefs: LinkedRef[];               // pull_requests.linked_refs
 *     repo: RepoRef;                         // { owner, name }
 *     files: { path: string; additions: number; deletions: number; patch: string | null }[];
 *   }
 *   type StoredIntent =
 *     | { status: 'ready'; record: PrIntentRecord }
 *     | { status: 'failed'; prId: string; headSha: string; error: string;
 *         provider: string | null; model: string | null; derivedAt: string };
 *   interface IntentStore {                  // implemented by intent/repository.ts (Drizzle)
 *     getPullContext(workspaceId: string, prId: string): Promise<IntentPullContext | undefined>; // workspace-scoped
 *     get(prId: string): Promise<StoredIntent | undefined>;
 *     saveReady(record: PrIntentRecord): Promise<void>;                       // upsert on pr_id
 *     saveFailed(row: { prId: string; headSha: string; provider: string; model: string; error: string }): Promise<void>;
 *   }
 *   interface IntentServiceDeps {
 *     store: IntentStore;
 *     settings: SettingsReader;                          // resolveFeatureModel(…, 'review_intent')
 *     llm: (id: Provider) => Promise<LLMProvider>;
 *     resolvers: ResolverDeps;                           // { github, git, docFetcher } (already in ports.ts)
 *     countTokens: (text: string) => number;
 *   }
 *   interface ForReviewResult {
 *     intent?: ReviewIntent;                             // { intent, in_scope, out_of_scope, confidence }
 *     record?: PrIntentRecord;
 *     origin: 'stored' | 'stale' | 'derived' | 'unavailable';
 *     reason?: string;
 *   }
 *   interface IntentPort {
 *     get(workspaceId: string, prId: string, log?: Logger): Promise<PrIntentResponse>;
 *     rederive(workspaceId: string, prId: string, log?: Logger): Promise<PrIntentResponse>;   // { status:'deriving' }
 *     forReview(workspaceId: string, prId: string, log?: Logger): Promise<ForReviewResult>;   // never needs a catch for LLM errors
 *   }
 *
 * `src/modules/intent/service.ts`:  `class IntentService implements IntentPort { constructor(deps: IntentServiceDeps) }`
 *
 * Log entry (pino shape `(obj, msg)`): msg contains `llm_call: intent_classifier`; obj has
 *   sections: { id: string; tokens: number }[], provider, model, tokensIn, tokensOut, costUsd,
 *   sources: { id: string; status: string }[], missing_context: { ref: string; reason: string }[], durationMs.
 */

const WS = 'ws-1';
const PR_ID = 'pr-1';
const REPO: RepoRef = { owner: 'acme', name: 'api' };

// Sentinels planted in inputs that must never reach a log line.
const DESC_SENTINEL = 'DESC_SENTINEL_7f2a';
const ISSUE_SENTINEL = 'ISSUE_SENTINEL_91bc';
const DOC_SENTINEL = 'DOC_SENTINEL_5d0e';
const HUNK_ADD = 'HUNK_SENTINEL_ADD_3c8a';
const HUNK_DEL = 'HUNK_SENTINEL_DEL_c41f';
const KEY_SENTINEL = 'sk-or-KEY_SENTINEL_e7a9';

const DESCRIPTION = [
  `Adds rate limiting to the public API. ${DESC_SENTINEL}`,
  'Closes #12',
  'Design: https://docs.example.com/design',
  `Also see https://private.example.com/spec?token=${KEY_SENTINEL}#section`,
].join('\n');

const PATCH = ['@@ -1,3 +1,4 @@ export function limiter() {', ' context line', `+${HUNK_ADD}`, `-${HUNK_DEL}`].join('\n');

function context(over: Partial<IntentPullContext> = {}): IntentPullContext {
  return {
    id: PR_ID,
    number: 482,
    title: 'Add rate limiting',
    body: DESCRIPTION,
    headSha: 'aaaaaaa1',
    linkedRefs: [],
    repo: REPO,
    files: [
      { path: 'src/limiter.ts', additions: 1, deletions: 1, patch: PATCH },
      { path: 'specs/rate-limit.md', additions: 10, deletions: 0, patch: '@@ -0,0 +1,10 @@' },
    ],
    ...over,
  };
}

const CLASSIFICATION = {
  intent: 'Add rate limiting to the public API.',
  in_scope: ['limiter middleware'],
  out_of_scope: ['auth changes'],
  sources_used: ['title', 'description', 'issue-1'],
  notes: null,
};

class FakeStore implements IntentStore {
  rows = new Map<string, StoredIntent>();
  saves: string[] = [];
  constructor(public ctx: IntentPullContext = context()) {}
  async getPullContext(ws: string, prId: string) {
    return ws === WS && prId === PR_ID ? this.ctx : undefined;
  }
  async get(prId: string) {
    return this.rows.get(prId);
  }
  async saveReady(record: PrIntentRecord) {
    this.saves.push('ready');
    this.rows.set(record.pr_id, { status: 'ready', record });
  }
  async saveFailed(row: { prId: string; headSha: string; provider: string; model: string; error: string }) {
    this.saves.push('failed');
    this.rows.set(row.prId, {
      status: 'failed',
      prId: row.prId,
      headSha: row.headSha,
      error: row.error,
      provider: row.provider,
      model: row.model,
      derivedAt: new Date().toISOString(),
    });
  }
}

/** Issue body carries a sentinel so the log test can prove bodies never reach a log. */
class SentinelGitHub extends MockGitHubClient {
  async getIssue(_repo: RepoRef, n: number): Promise<IssueMeta> {
    return { number: n, title: `Rate limit issue ${n}`, body: `Need limits. ${ISSUE_SENTINEL}`, state: 'open' };
  }
}

/** completeStructured waits for `release()`, so a test can overlap callers. */
class GatedLLM extends MockLLMProvider {
  started = 0;
  release!: () => void;
  private gate = new Promise<void>((r) => (this.release = r));
  async completeStructured<T>(req: StructuredRequest<T>): Promise<StructuredResult<T>> {
    this.started++;
    await this.gate;
    return super.completeStructured(req);
  }
}

/** Narrows a forReview result to the arms that carry an intent. */
function withIntent(res: ForReviewResult): Extract<ForReviewResult, { intent: unknown }> {
  if (res.origin === 'unavailable') throw new Error(`expected an intent, got unavailable (${res.reason})`);
  return res;
}

const structuredCalls =(llm: MockLLMProvider) => llm.calls.filter((c) => c.method === 'completeStructured');

function capture() {
  const entries: { level: string; obj: Record<string, unknown>; msg?: string }[] = [];
  const at = (level: string) => (obj: unknown, msg?: string) => void entries.push({ level, obj: obj as Record<string, unknown>, msg });
  const logger: Logger = { info: at('info'), warn: at('warn'), error: at('error'), debug: at('debug') };
  return { logger, entries };
}

function make(opts: { llm?: MockLLMProvider; ctx?: IntentPullContext } = {}) {
  const llm = opts.llm ?? new MockLLMProvider('openai', { structuredBySchema: { IntentClassification: CLASSIFICATION } });
  const store = new FakeStore(opts.ctx);
  const settings = { list: async () => [] };
  const providers: string[] = [];
  const docFetcher = new MockDocFetcher({
    'https://docs.example.com/design': { ok: true, text: `The design. ${DOC_SENTINEL}`, truncated: false },
  });
  const service = new IntentService({
    store,
    settings,
    llm: async (id) => {
      providers.push(id);
      return llm as LLMProvider;
    },
    resolvers: {
      github: new SentinelGitHub(),
      git: new MockGitClient({ filesAt: { 'specs/rate-limit.md': 'The rate limit plan: 100 requests per minute per key.' } }),
      docFetcher,
    },
    countTokens: (t) => t.length,
  });
  return { service, store, llm, settings, providers, docFetcher };
}

/** The background derivation finished (a ready or failed row is served). */
const settled = (service: IntentService, log?: Logger) =>
  vi.waitFor(async () => {
    expect((await service.get(WS, PR_ID, log)).status).not.toBe('deriving');
  });

const readyRecord = (over: Partial<PrIntentRecord> = {}): PrIntentRecord => ({
  pr_id: PR_ID,
  intent: 'Stored intent',
  in_scope: ['a'],
  out_of_scope: ['b'],
  confidence: 'medium',
  sources: [] as IntentSource[],
  missing_context: [],
  notes: null,
  head_sha: 'aaaaaaa1',
  provider: 'openrouter',
  model: 'm',
  tokens_in: 10,
  tokens_out: 5,
  cost_usd: 0.002,
  derived_at: '2026-11-01T00:00:00.000Z',
  ...over,
});

describe('IntentService.get', () => {
  it('no row: starts a background derivation and answers deriving; then ready with the full record', async () => {
    const { service, llm, providers } = make();

    const first = await service.get(WS, PR_ID);
    expect(first).toEqual({ status: 'deriving', intent: null });
    expect(PrIntentResponse.safeParse(first).success).toBe(true);

    await settled(service);
    const res = await service.get(WS, PR_ID);
    expect(PrIntentResponse.safeParse(res).success).toBe(true);
    expect(res.status).toBe('ready');
    if (res.status !== 'ready') throw new Error('unreachable');

    const expected = await resolveFeatureModel({ list: async () => [] }, WS, 'review_intent');
    expect(providers).toEqual([expected.provider]);
    expect(res.intent).toMatchObject({
      pr_id: PR_ID,
      intent: CLASSIFICATION.intent,
      in_scope: CLASSIFICATION.in_scope,
      out_of_scope: CLASSIFICATION.out_of_scope,
      head_sha: 'aaaaaaa1',
      provider: expected.provider,
      model: expected.model,
      tokens_in: 100, // MockLLMProvider usage
      tokens_out: 50,
      cost_usd: 0.001,
    });
    // linked issue read → code confidence high (the model gave none)
    expect(res.intent.confidence).toBe('high');
    expect(Date.parse(res.intent.derived_at)).not.toBeNaN();
    // sources: the issue and the changed plan were read; the unreachable page is listed, not dropped
    const byKind = (k: string) => res.intent.sources.filter((s) => s.kind === k);
    expect(byKind('issue')[0]).toMatchObject({ status: 'used' });
    expect(byKind('changed_doc')[0]).toMatchObject({ ref: 'specs/rate-limit.md', status: 'used' });
    expect(res.intent.missing_context.length).toBeGreaterThan(0);
    expect(res.intent.missing_context.map((m) => m.ref)).toEqual(
      res.intent.sources.filter((s) => s.status === 'unavailable').map((s) => s.ref),
    );
    expect(structuredCalls(llm)).toHaveLength(1);
  });

  it('a stored row is reused: a second get makes no LLM call', async () => {
    const { service, llm } = make();
    await service.get(WS, PR_ID);
    await settled(service);
    expect(structuredCalls(llm)).toHaveLength(1);

    for (let i = 0; i < 3; i++) expect((await service.get(WS, PR_ID)).status).toBe('ready');
    expect(structuredCalls(llm)).toHaveLength(1);
  });

  it('the model can only lower the confidence (code says high, model says low → low)', async () => {
    const llm = new MockLLMProvider('openai', {
      structuredBySchema: { IntentClassification: { ...CLASSIFICATION, confidence: 'low' } },
    });
    const { service } = make({ llm });
    await service.get(WS, PR_ID);
    await settled(service);
    const res = await service.get(WS, PR_ID);
    expect(res.status === 'ready' && res.intent.confidence).toBe('low');
  });

  it('a PR outside the workspace is a 404 and nothing is derived', async () => {
    const { service, llm } = make();
    await expect(service.get('other-ws', PR_ID)).rejects.toBeInstanceOf(NotFoundError);
    expect(structuredCalls(llm)).toHaveLength(0);
  });

  it('head moved: the stored record is served as stale, with no automatic re-derive; rederive derives again', async () => {
    const { service, store, llm } = make();
    await service.get(WS, PR_ID);
    await settled(service);
    expect(structuredCalls(llm)).toHaveLength(1);

    store.ctx = context({ headSha: 'bbbbbbb2' });
    const stale = await service.get(WS, PR_ID);
    expect(PrIntentResponse.safeParse(stale).success).toBe(true);
    expect(stale.status).toBe('stale');
    expect(stale.intent).toMatchObject({ head_sha: 'aaaaaaa1', intent: CLASSIFICATION.intent });
    await service.get(WS, PR_ID);
    expect(structuredCalls(llm)).toHaveLength(1);

    const again = await service.rederive(WS, PR_ID);
    expect(again).toEqual({ status: 'deriving', intent: null });
    await vi.waitFor(async () => expect((await service.get(WS, PR_ID)).status).toBe('ready'));
    const fresh = await service.get(WS, PR_ID);
    expect(fresh.intent).toMatchObject({ head_sha: 'bbbbbbb2' });
    expect(structuredCalls(llm)).toHaveLength(2);
  });

  it('rederive also works on a current (ready) row', async () => {
    const { service, llm } = make();
    await service.get(WS, PR_ID);
    await settled(service);
    await service.rederive(WS, PR_ID);
    await vi.waitFor(() => expect(structuredCalls(llm)).toHaveLength(2));
  });
});

describe('IntentService in-flight dedupe', () => {
  it('get + forReview at the same time make exactly ONE LLM call', async () => {
    const llm = new GatedLLM('openai', { structuredBySchema: { IntentClassification: CLASSIFICATION } });
    const { service } = make({ llm });

    const first = await service.get(WS, PR_ID);
    expect(first.status).toBe('deriving');
    const review = service.forReview(WS, PR_ID);
    const second = await service.get(WS, PR_ID);
    expect(second.status).toBe('deriving');
    await vi.waitFor(() => expect(llm.started).toBeGreaterThan(0));
    llm.release();

    const res = withIntent(await review);
    expect(res.origin).toBe('derived');
    expect(res.intent).toMatchObject({ intent: CLASSIFICATION.intent, in_scope: CLASSIFICATION.in_scope, confidence: 'high' });
    expect(res.record.pr_id).toBe(PR_ID);
    expect(llm.started).toBe(1);
    expect(structuredCalls(llm)).toHaveLength(1);
  });

  it('forReview first, then get and rederive while it runs: still one call', async () => {
    const llm = new GatedLLM('openai', { structuredBySchema: { IntentClassification: CLASSIFICATION } });
    const { service } = make({ llm });

    const review = service.forReview(WS, PR_ID);
    const got = await service.get(WS, PR_ID);
    const redo = await service.rederive(WS, PR_ID);
    expect(got.status).toBe('deriving');
    expect(redo.status).toBe('deriving');
    llm.release();
    await review;
    expect(llm.started).toBe(1);
  });
});

describe('IntentService failures', () => {
  const failing = (message: string) => {
    const llm = new MockLLMProvider('openai', { structuredBySchema: { IntentClassification: CLASSIFICATION } });
    llm.completeStructured = async () => {
      throw new Error(message);
    };
    return llm;
  };

  it('LLM failure: the row stores the fixed reason code; the response has intent null + reason, no provider text', async () => {
    const leak = `${'x'.repeat(600)} ${KEY_SENTINEL}`;
    const { service, store } = make({ llm: failing(leak) });

    await service.get(WS, PR_ID);
    await settled(service);

    const row = store.rows.get(PR_ID);
    expect(row).toMatchObject({ status: 'failed', headSha: 'aaaaaaa1', error: 'provider_error' });
    const res = await service.get(WS, PR_ID);
    expect(PrIntentResponse.safeParse(res).success).toBe(true);
    expect(res).toEqual({ status: 'failed', intent: null, reason: 'provider_error' });
    expect(JSON.stringify(res)).not.toContain(KEY_SENTINEL);
    expect(JSON.stringify(res)).not.toContain('xxxxx');
    expect((row as { error: string }).error).toBe((res as { reason: string }).reason);
  });

  it('a failed row is served as failed (no automatic retry); rederive recovers', async () => {
    const llm = failing('upstream 503');
    const { service } = make({ llm });
    await service.get(WS, PR_ID);
    await settled(service);
    const calls = structuredCalls(llm).length;
    await service.get(WS, PR_ID);
    expect((await service.get(WS, PR_ID)).status).toBe('failed');
    expect(structuredCalls(llm).length).toBe(calls);

    // the provider is back
    llm.completeStructured = MockLLMProvider.prototype.completeStructured.bind(llm);
    await service.rederive(WS, PR_ID);
    await vi.waitFor(async () => expect((await service.get(WS, PR_ID)).status).toBe('ready'));
  });

  it('an unreadable LLM provider (no key) is also a failed row, never an unhandled rejection', async () => {
    const { service, store } = make();
    const broken = new IntentService({
      store,
      settings: { list: async () => [] },
      llm: async () => {
        throw new Error('OPENROUTER_API_KEY is not configured');
      },
      resolvers: { github: new SentinelGitHub(), git: new MockGitClient(), docFetcher: new MockDocFetcher() },
      countTokens: (t) => t.length,
    });
    await broken.get(WS, PR_ID);
    await settled(broken);
    expect(store.rows.get(PR_ID)).toMatchObject({ status: 'failed' });
  });
});

describe('IntentService.forReview', () => {
  it('stored: a ready row at the current head is used without an LLM call', async () => {
    const { service, store, llm } = make();
    store.rows.set(PR_ID, { status: 'ready', record: readyRecord({ confidence: 'medium' }) });
    const res = withIntent(await service.forReview(WS, PR_ID));
    expect(res.origin).toBe('stored');
    expect(res.intent).toEqual({ intent: 'Stored intent', in_scope: ['a'], out_of_scope: ['b'], confidence: 'medium' });
    expect(res.record).toMatchObject({ pr_id: PR_ID, head_sha: 'aaaaaaa1' });
    expect(structuredCalls(llm)).toHaveLength(0);
  });

  it('stale: a ready row for an older head is still used (and flagged), not re-derived', async () => {
    const { service, store, llm } = make();
    store.rows.set(PR_ID, { status: 'ready', record: readyRecord({ head_sha: 'oldoldo0' }) });
    const res = withIntent(await service.forReview(WS, PR_ID));
    expect(res.origin).toBe('stale');
    expect(res.intent.intent).toBe('Stored intent');
    expect(res.record.head_sha).toBe('oldoldo0');
    expect(structuredCalls(llm)).toHaveLength(0);
  });

  it('derived: no row → derives, stores it, and returns it', async () => {
    const { service, store, llm } = make();
    const res = withIntent(await service.forReview(WS, PR_ID));
    expect(res.origin).toBe('derived');
    expect(res.intent.intent).toBe(CLASSIFICATION.intent);
    expect(store.rows.get(PR_ID)?.status).toBe('ready');
    expect(structuredCalls(llm)).toHaveLength(1);
    // the next review reuses it
    expect((await service.forReview(WS, PR_ID)).origin).toBe('stored');
    expect(structuredCalls(llm)).toHaveLength(1);
  });

  it('a failed row is not an intent: the review derives again', async () => {
    const { service, store, llm } = make();
    await store.saveFailed({ prId: PR_ID, headSha: 'aaaaaaa1', provider: 'openai', model: 'm', error: 'earlier failure' });
    const res = await service.forReview(WS, PR_ID);
    expect(res.origin).toBe('derived');
    expect(structuredCalls(llm)).toHaveLength(1);
  });

  it('unavailable: a classifier failure resolves (does not reject) with a short reason and no intent', async () => {
    const llm = new MockLLMProvider('openai');
    llm.completeStructured = async () => {
      throw new Error('upstream 503 ' + 'z'.repeat(2000));
    };
    const { service } = make({ llm });
    const res = await service.forReview(WS, PR_ID);
    expect(res).toEqual({ origin: 'unavailable', reason: 'provider_error' });
  });
});

describe('IntentService failure reason mapping', () => {
  const llmThrowing = (err: unknown) => {
    const llm = new MockLLMProvider('openai');
    llm.completeStructured = async () => {
      throw err;
    };
    return llm;
  };
  const zodError = () => {
    const parsed = z.object({ a: z.string() }).safeParse({});
    if (parsed.success) throw new Error('unreachable');
    return parsed.error;
  };

  /** forReview exposes the code; the stored row and the GET response must carry the same one. */
  async function expectReason(service: IntentService, store: FakeStore, reason: string) {
    const res = await service.forReview(WS, PR_ID);
    expect(res).toEqual({ origin: 'unavailable', reason });
    expect(store.rows.get(PR_ID)).toMatchObject({ status: 'failed', error: reason });
    const got = await service.get(WS, PR_ID);
    expect(PrIntentResponse.parse(got)).toEqual({ status: 'failed', intent: null, reason });
  }

  it.each([
    ['a timeout from the classifier', () => new TimeoutError(60_000), 'timeout'],
    ['a ConfigError from the classifier', () => new ConfigError('OPENAI_API_KEY is not configured'), 'no_provider_key'],
    ['a StructuredOutputError from the classifier', () => new StructuredOutputError('bad model output'), 'invalid_output'],
    ['an LlmTimeoutError from the classifier', () => new LlmTimeoutError('provider timed out'), 'timeout'],
    // Classification is by class, never by message text.
    ['a plain Error whose text says "schema validation"', () => new Error('Response failed schema validation'), 'provider_error'],
    ['a ZodError from the classifier', () => zodError(), 'provider_error'],
    ['any other classifier error', () => new Error('upstream 503'), 'provider_error'],
  ])('%s -> %s', async (_name, mk, reason) => {
    const { service, store } = make({ llm: llmThrowing(mk()) });
    await expectReason(service, store, reason);
  });

  // The phase decides, not the class: an adapter's ExternalServiceError in the classifier phase is a provider error.
  it('an ExternalServiceError "schema validation" from the classifier -> provider_error, not invalid_output', async () => {
    const { service, store } = make({
      llm: llmThrowing(new ExternalServiceError('OpenAI structured output failed schema validation')),
    });
    await expectReason(service, store, 'provider_error');
  });

  it('a plain ExternalServiceError from the classifier -> provider_error, not github_unavailable', async () => {
    const { service, store } = make({ llm: llmThrowing(new ExternalServiceError('upstream 502')) });
    await expectReason(service, store, 'provider_error');
  });

  it('a ConfigError during preparation (settings read) -> internal, not github_unavailable', async () => {
    const { service, store } = withPrep({
      settings: {
        list: async () => {
          throw new ConfigError('bad feature model setting');
        },
      },
    });
    await expectReason(service, store, 'internal');
  });

  it('a missing provider key (llm factory throws ConfigError) -> no_provider_key', async () => {
    const { service, store } = make();
    const broken = new IntentService({
      store,
      settings: { list: async () => [] },
      llm: async () => {
        throw new ConfigError('OPENROUTER_API_KEY is not configured');
      },
      resolvers: { github: new SentinelGitHub(), git: new MockGitClient(), docFetcher: new MockDocFetcher() },
      countTokens: (t) => t.length,
    });
    await expectReason(broken, store, 'no_provider_key');
  });

  function withPrep(over: { store?: FakeStore; settings?: { list: () => Promise<never[]> } }) {
    const store = over.store ?? new FakeStore();
    const service = new IntentService({
      store,
      settings: over.settings ?? { list: async () => [] },
      llm: async () => new MockLLMProvider('openai', { structuredBySchema: { IntentClassification: CLASSIFICATION } }) as LLMProvider,
      resolvers: {
        github: new SentinelGitHub(),
        git: new MockGitClient({ filesAt: { 'specs/rate-limit.md': 'plan' } }),
        docFetcher: new MockDocFetcher(),
      },
      countTokens: (t) => t.length,
    });
    return { service, store };
  }

  // Resolvers degrade a failing GitHub source to `missing_context`, so an ExternalServiceError
  // only escapes preparation from elsewhere in it (here the settings read, before the classifier phase).
  it('an ExternalServiceError during preparation (before the classifier call) -> github_unavailable', async () => {
    const { service, store } = withPrep({
      settings: {
        list: async () => {
          throw new ExternalServiceError('GitHub is down');
        },
      },
    });
    await expectReason(service, store, 'github_unavailable');
  });

  it('a GitHub failure on one source is not a derivation failure: it lands in missing_context', async () => {
    class DownGitHub extends SentinelGitHub {
      async getIssue(): Promise<IssueMeta> {
        throw new ExternalServiceError('GitHub is down');
      }
    }
    const down = new IntentService({
      store: new FakeStore(),
      settings: { list: async () => [] },
      llm: async () => new MockLLMProvider('openai', { structuredBySchema: { IntentClassification: CLASSIFICATION } }) as LLMProvider,
      resolvers: { github: new DownGitHub(), git: new MockGitClient(), docFetcher: new MockDocFetcher() },
      countTokens: (t) => t.length,
    });
    expect((await down.forReview(WS, PR_ID)).origin).toBe('derived');
  });

  it('any other preparation/store error -> internal', async () => {
    const store = new FakeStore();
    store.saveReady = async () => {
      throw new Error('connection terminated');
    };
    const { service } = withPrep({ store });
    await expectReason(service, store, 'internal');
  });

  it('a stored failed row with an unknown code is served as `internal`', async () => {
    const { service, store } = make();
    await store.saveFailed({ prId: PR_ID, headSha: 'aaaaaaa1', provider: 'openai', model: 'm', error: 'legacy free text' });
    expect(await service.get(WS, PR_ID)).toEqual({ status: 'failed', intent: null, reason: 'internal' });
  });

  it('masks ghp_, github_pat_ and sk- tokens: none reaches the log or the response, but a warn is logged', async () => {
    // every GitHub token prefix (p o u s r), a fine-grained PAT with `_` inside its body, and an sk- key
    const GH = ['ghp', 'gho', 'ghu', 'ghs', 'ghr'].map((p) => `${p}_SENTINEL123abcDEF456`);
    const PAT = 'github_pat_SENTINEL_11AAAbbb22_tailPART9';
    const SK = 'sk-SENTINEL789zzyyxx';
    const secrets = [...GH, PAT, SK];
    const fragments = ['SENTINEL', '11AAAbbb22', 'tailPART9', 'DEF456', 'zzyyxx'];
    const { service, store } = make({
      llm: llmThrowing(new Error(`401 for ${GH.join(' ')} and\n${PAT} and ${SK} denied`)),
    });
    const { logger, entries } = capture();

    const res = await service.forReview(WS, PR_ID, logger);

    expect(res).toEqual({ origin: 'unavailable', reason: 'provider_error' });
    const logged = JSON.stringify(entries);
    expect(entries.some((e) => e.level === 'warn')).toBe(true);
    expect(logged).toContain('401 for');
    for (const s of [...secrets, ...fragments]) expect(logged, s).not.toContain(s);
    const out = JSON.stringify([res, await service.get(WS, PR_ID), store.rows.get(PR_ID)]);
    for (const s of [...secrets, ...fragments]) expect(out, s).not.toContain(s);
  });
});

describe('IntentService classifier request', () => {
  it('sends hunk headers only: a +/- change line never reaches the model; the plan, issue and doc do', async () => {
    const { service, llm } = make();
    await service.get(WS, PR_ID);
    await settled(service);

    const req = structuredCalls(llm)[0]!.req as { messages: { role: string; content: string }[]; schemaName: string };
    expect(req.schemaName).toBe('IntentClassification');
    const all = req.messages.map((m) => m.content).join('\n');
    expect(all).toContain('@@ -1,3 +1,4 @@');
    expect(all).toContain('src/limiter.ts');
    expect(all).not.toContain(HUNK_ADD);
    expect(all).not.toContain(HUNK_DEL);
    expect(all).not.toContain('context line');
    // sources assembled by code do reach it
    expect(all).toContain(DESC_SENTINEL);
    expect(all).toContain(ISSUE_SENTINEL);
    expect(all).toContain(DOC_SENTINEL);
    expect(all).toContain('The rate limit plan');
  });
});

/**
 * SPEC-02 T5 [TDD] — `IntentPort.peek(workspaceId, prId)`: a read with no side effects (AC-33).
 * ASSUMED: returns `{ status: 'ready'|'stale'|'deriving'|'failed'|'none'; intent?: Intent }`;
 * `deriving` while an in-flight entry exists, otherwise the stored row + head-SHA compare; never derives.
 */
describe('IntentService.peek', () => {
  const quiet = (ms = 20) => new Promise((r) => setTimeout(r, ms));

  it('no row → none; makes 0 LLM calls, starts no derivation and stores nothing', async () => {
    const { service, store, llm } = make();
    const res = await service.peek(WS, PR_ID);
    expect(res).toEqual({ status: 'none' });
    await quiet();
    expect(structuredCalls(llm)).toHaveLength(0);
    expect(store.saves).toEqual([]);
    expect(store.rows.size).toBe(0);
    // a second peek is the same: it never registered an in-flight entry that would turn into `deriving`
    expect(await service.peek(WS, PR_ID)).toEqual({ status: 'none' });
  });

  it('ready row at the current head → ready with the intent; a moved head → stale; a failed row → failed', async () => {
    const { service, store, llm } = make();
    store.rows.set(PR_ID, { status: 'ready', record: readyRecord() });
    const ready = await service.peek(WS, PR_ID);
    expect(ready.status).toBe('ready');
    expect(ready.intent).toMatchObject({ intent: 'Stored intent', in_scope: ['a'], out_of_scope: ['b'] });

    store.ctx = context({ headSha: 'bbbbbbb2' });
    const stale = await service.peek(WS, PR_ID);
    expect(stale.status).toBe('stale');
    expect(stale.intent).toMatchObject({ intent: 'Stored intent' });

    store.rows.set(PR_ID, {
      status: 'failed',
      prId: PR_ID,
      headSha: 'aaaaaaa1',
      error: 'provider_error',
      provider: 'openai',
      model: 'm',
      derivedAt: '2026-11-01T00:00:00.000Z',
    });
    const failed = await service.peek(WS, PR_ID);
    expect(failed.status).toBe('failed');
    expect(failed.intent).toBeUndefined();

    expect(structuredCalls(llm)).toHaveLength(0);
    expect(store.saves).toEqual([]);
  });

  it('a derivation in flight → deriving (and peek itself still makes no call)', async () => {
    const llm = new GatedLLM('openai', { structuredBySchema: { IntentClassification: CLASSIFICATION } });
    const { service } = make({ llm });
    const review = service.forReview(WS, PR_ID);
    await vi.waitFor(() => expect(llm.started).toBe(1));
    expect((await service.peek(WS, PR_ID)).status).toBe('deriving');
    llm.release();
    await review;
    expect(llm.started).toBe(1);
    expect((await service.peek(WS, PR_ID)).status).toBe('ready');
  });
});

describe('IntentService logging', () => {
  it('one `llm_call: intent_classifier` entry with the metadata, and no bodies, hunk lines, tokens or keys anywhere', async () => {
    const { service, llm } = make();
    const { logger, entries } = capture();

    await service.get(WS, PR_ID, logger);
    await settled(service, logger);

    const calls = entries.filter((e) => (e.msg ?? '').includes('llm_call: intent_classifier'));
    expect(calls).toHaveLength(1);
    const o = calls[0]!.obj as {
      sections: { id: string; tokens: number }[];
      provider: string;
      model: string;
      tokensIn: number;
      tokensOut: number;
      costUsd: number | null;
      sources: { id: string; status: string }[];
      missing_context: { ref: string; reason: string }[];
      durationMs: number;
    };
    const expected = await resolveFeatureModel({ list: async () => [] }, WS, 'review_intent');
    expect(o.provider).toBe(expected.provider);
    expect(o.model).toBe(expected.model);
    expect([o.tokensIn, o.tokensOut, o.costUsd]).toEqual([100, 50, 0.001]);
    expect(typeof o.durationMs).toBe('number');

    const ids = o.sections.map((s) => s.id);
    expect(ids).toEqual(expect.arrayContaining(['title', 'description', 'issue-1', 'doc-1', 'files']));
    for (const s of o.sections) expect(s.tokens, s.id).toBeGreaterThan(0);
    expect(o.sources.every((s) => typeof s.id === 'string' && typeof s.status === 'string')).toBe(true);
    expect(o.sources.some((s) => s.status === 'unavailable')).toBe(true);
    expect(o.missing_context.length).toBeGreaterThan(0);
    for (const m of o.missing_context) {
      expect(m.reason.length).toBeGreaterThan(0);
      expect(m.ref).not.toMatch(/[?#]/); // query string and fragment are stripped
    }
    expect(o.missing_context.some((m) => m.ref.startsWith('https://private.example.com/spec'))).toBe(true);

    // The sentinels were really sent to the classifier ...
    const sent = JSON.stringify(structuredCalls(llm)[0]!.req);
    for (const s of [DESC_SENTINEL, ISSUE_SENTINEL, DOC_SENTINEL]) expect(sent, s).toContain(s);
    // ... and appear in NO log entry of the whole derivation.
    const logged = JSON.stringify(entries);
    for (const s of [DESC_SENTINEL, ISSUE_SENTINEL, DOC_SENTINEL, HUNK_ADD, HUNK_DEL, KEY_SENTINEL]) {
      expect(logged, s).not.toContain(s);
    }
  });

  it('a failed derivation logs without echoing the PR text either', async () => {
    const llm = new MockLLMProvider('openai');
    llm.completeStructured = async () => {
      throw new Error('upstream 503');
    };
    const { service } = make({ llm });
    const { logger, entries } = capture();
    await service.get(WS, PR_ID, logger);
    await settled(service, logger);
    const logged = JSON.stringify(entries);
    for (const s of [DESC_SENTINEL, ISSUE_SENTINEL, DOC_SENTINEL, HUNK_ADD, HUNK_DEL, KEY_SENTINEL]) {
      expect(logged, s).not.toContain(s);
    }
  });
});
