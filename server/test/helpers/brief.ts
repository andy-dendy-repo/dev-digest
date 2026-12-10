import type {
  BlastRadiusResponse,
  Intent,
  LLMProvider,
  PrDetail,
  StructuredRequest,
  StructuredResult,
} from '@devdigest/shared';
import { MockLLMProvider } from '../../src/adapters/mocks.js';
import type { Logger } from '../../src/modules/reviews/ports.js';
import type { PullRecord } from '../../src/modules/pulls/ports.js';
import type { BriefDeps, BriefStore } from '../../src/modules/brief/ports.js';

/**
 * Shared fixtures + in-memory fakes of the brief module's ports (SPEC-02, T5/T6).
 *
 * ASSUMED PORT SHAPES (plan "Decisions → Ports"; names below are what the tests use):
 *   BriefStore { get(prId): Promise<unknown | null>; save(prId, record): Promise<void> }
 *   BriefDeps  { store, pulls: Pick<PullsPort,'findPull'>,
 *                loadDetail(ws, prId) -> { detail: PrDetail; source: 'github' | 'stored' },
 *                blast(ws, prId) -> BlastRadiusResponse,
 *                intent: { peek(ws, prId) -> { status: 'ready'|'stale'|'deriving'|'failed'|'none'; intent?: Intent } },
 *                agents: { listEnabled(ws) -> Agent[] },
 *                projectContext: { forRun(ws, repoId, agentId) -> { docs, skipped } },
 *                settings: SettingsReader, llm(provider) -> Promise<LLMProvider>,
 *                countTokens(text) -> number, now() -> Date }
 */

export const WS = 'ws-1';
export const PR_ID = 'pr-1';
export const REPO_ID = 'repo-1';

// Sentinels planted in inputs; none may reach a log line (AC-72).
export const MARK = {
  title: 'TITLE_MARK_a1',
  body: 'BODY_MARK_b2',
  issueTitle: 'ISSUETITLE_MARK_c3',
  issueBody: 'ISSUEBODY_MARK_d4',
  intent: 'INTENT_MARK_e5',
  doc: 'DOC_MARK_f6',
  answer: 'ANSWER_MARK_g7',
  key: 'sk-KEY_MARK_h8i9j0',
  addedLine: 'addedLineMarker',
  contextLine: 'contextLineMarker',
  hunkCtx: 'hunkCtxMarker',
} as const;

export const PATCH = [
  `@@ -10,6 +10,9 @@ function ${MARK.hunkCtx}()`,
  ` const ${MARK.contextLine} = 2;`,
  `+const ${MARK.addedLine} = 1;`,
].join('\n');

/** The answer the mock model returns: one invented ref, one caller ref. */
export const ANSWER = {
  summary: `${MARK.answer} Adds rate limiting so one client cannot exhaust the pool.`,
  risks: [
    {
      kind: 'security',
      title: `${MARK.answer} bypass`,
      explanation: `${MARK.answer} explanation`,
      severity: 'high',
      file_refs: ['src/limiter.ts:10', './src/limiter.ts:20-25', 'src/ghost.ts'],
    },
  ],
  review_focus: [{ file: 'src/limiter.ts', line: 10, reason: `${MARK.answer} start here` }],
};

export const INTENT: Intent = {
  intent: `${MARK.intent} limit the public API`,
  in_scope: ['limiter middleware'],
  out_of_scope: ['auth'],
};

export function blastResponse(over: Partial<BlastRadiusResponse> = {}): BlastRadiusResponse {
  return {
    changed_symbols: [{ name: 'rateLimit', file: 'src/limiter.ts', kind: 'function' }],
    downstream: [
      {
        symbol: 'rateLimit',
        callers: [{ name: 'publicRouter', file: 'src/router.ts', line: 23 }],
        endpoints_affected: ['GET /x'],
        crons_affected: [],
        rank: 0.9,
        truncated: false,
      },
    ],
    summary: '1 changed symbol, 1 caller',
    degraded: false,
    reason: null,
    indexed_sha: null,
    limits: { max_callers_per_symbol: 20, bfs_depth: 2 },
    ...over,
  };
}

export function detail(over: Partial<PrDetail> = {}): PrDetail {
  return {
    number: 482,
    title: `${MARK.title} Add rate limiting`,
    author: 'marisa',
    branch: 'feat/rl',
    base: 'main',
    head_sha: 'sha-new',
    additions: 55,
    deletions: 3,
    files_count: 3,
    status: 'open',
    body: `${MARK.body} Adds rate limiting. Closes #12.`,
    files: [
      { path: 'src/limiter.ts', additions: 30, deletions: 2, patch: PATCH },
      { path: 'src/limiter.test.ts', additions: 20, deletions: 0, patch: PATCH },
      { path: 'docs/guide.md', additions: 5, deletions: 1, patch: PATCH },
    ],
    commits: [],
    linked_issue: { number: 12, title: `${MARK.issueTitle} limits`, body: `${MARK.issueBody} need limits`, state: 'open' },
    ...over,
  };
}

export function pullRecord(over: Partial<PullRecord> = {}): PullRecord {
  return {
    id: PR_ID,
    repoId: REPO_ID,
    number: 482,
    title: 'Add rate limiting',
    author: 'marisa',
    branch: 'feat/rl',
    base: 'main',
    headSha: 'sha-new',
    lastReviewedSha: null,
    additions: 55,
    deletions: 3,
    filesCount: 3,
    status: 'open',
    body: null,
    openedAt: null,
    updatedAt: null,
    ...over,
  };
}

export class FakeBriefStore implements BriefStore {
  rows = new Map<string, unknown>();
  saves = 0;
  async get(prId: string) {
    return this.rows.has(prId) ? this.rows.get(prId) : null;
  }
  async save(prId: string, record: unknown) {
    this.saves++;
    this.rows.set(prId, record);
  }
}

/** completeStructured waits for `release()`; lets a test overlap callers or hold a call open. */
export class GatedLLM extends MockLLMProvider {
  started = 0;
  release!: () => void;
  private gate = new Promise<void>((r) => (this.release = r));
  async completeStructured<T>(req: StructuredRequest<T>): Promise<StructuredResult<T>> {
    this.started++;
    await this.gate;
    return super.completeStructured(req);
  }
}

/** A model that never answers (until the test lets it, through `settle`). */
export class HangingLLM extends MockLLMProvider {
  started = 0;
  settle!: () => void;
  private gate = new Promise<void>((r) => (this.settle = r));
  async completeStructured<T>(req: StructuredRequest<T>): Promise<StructuredResult<T>> {
    this.started++;
    await this.gate;
    return super.completeStructured(req);
  }
}

export const structuredCalls = (llm: MockLLMProvider) => llm.calls.filter((c) => c.method === 'completeStructured');

export function capture() {
  const entries: { level: string; obj: Record<string, unknown>; msg?: string }[] = [];
  const at = (level: string) => (obj: unknown, msg?: string) => void entries.push({ level, obj: obj as Record<string, unknown>, msg });
  const logger: Logger = { info: at('info'), warn: at('warn'), error: at('error'), debug: at('debug') };
  const llmCalls = () => entries.filter((e) => (e.msg ?? '').includes('llm_call: risk_brief'));
  return { logger, entries, llmCalls };
}

export const approxTokens = (t: string) => Math.ceil(t.length / 4);

export interface BriefFixtureState {
  store: FakeBriefStore;
  llm: MockLLMProvider;
  pull: PullRecord | null;
  detail: PrDetail;
  source: 'github' | 'stored';
  blast: () => Promise<BlastRadiusResponse>;
  intent: () => Promise<{ status: 'ready' | 'stale' | 'deriving' | 'failed' | 'none'; intent?: Intent }>;
  /** Enabled agents, in the order the store returns them. */
  agents: { id: string; name: string }[];
  /** Documents per agent id: path → text, or null (unreadable). */
  docs: Record<string, Record<string, string | null>>;
  settingsRows: unknown[];
  providers: string[];
  llmError: unknown;
  forRunCalls: string[];
}

export function makeBriefDeps(over: Partial<BriefFixtureState> = {}) {
  const state: BriefFixtureState = {
    store: new FakeBriefStore(),
    llm: new MockLLMProvider('openai', { structuredBySchema: { PrBriefAnswer: ANSWER } }),
    pull: pullRecord(),
    detail: detail(),
    source: 'github',
    blast: async () => blastResponse(),
    intent: async () => ({ status: 'ready', intent: INTENT }),
    agents: [{ id: 'agent-a', name: 'a-agent' }],
    docs: { 'agent-a': { 'specs/rate-limit.md': `${MARK.doc} The plan: 100 requests per minute.` } },
    settingsRows: [],
    providers: [],
    llmError: undefined,
    forRunCalls: [],
    ...over,
  };

  const deps = {
    store: state.store,
    pulls: {
      findPull: async (ws: string, prId: string) =>
        ws === WS && prId === PR_ID && state.pull ? { pull: state.pull, repo: { id: REPO_ID, owner: 'acme', name: 'api' } } : null,
    },
    loadDetail: async () => ({ detail: state.detail, source: state.source }),
    blast: async () => state.blast(),
    intent: { peek: async () => state.intent() },
    agents: { listEnabled: async () => state.agents as never },
    projectContext: {
      forRun: async (_ws: string, _repoId: string, agentId: string) => {
        state.forRunCalls.push(agentId);
        const own = state.docs[agentId] ?? {};
        const docs = Object.entries(own)
          .filter(([, text]) => text !== null)
          .map(([path, text]) => ({ path, text: text as string, tokens: approxTokens(text as string), from: 'agent' as const, skillName: null }));
        const skipped = Object.entries(own)
          .filter(([, text]) => text === null)
          .map(([path]) => ({ path, reason: 'missing' as const }));
        return { docs, skipped };
      },
    },
    settings: { list: async () => state.settingsRows as never },
    llm: async (provider: string) => {
      state.providers.push(provider);
      if (state.llmError) throw state.llmError;
      return state.llm as LLMProvider;
    },
    countTokens: approxTokens,
    now: () => new Date('2026-12-10T10:00:00.000Z'),
  };

  return { deps: deps as unknown as BriefDeps, state };
}
