import { describe, it, expect } from 'vitest';
import type {
  Agent,
  CompletionRequest,
  CompletionResult,
  Finding,
  LLMProvider,
  ModelInfo,
  Review,
  RunTrace,
  StructuredRequest,
  StructuredResult,
  UnifiedDiff,
} from '@devdigest/shared';
import { MockGitClient } from '../src/adapters/mocks.js';
import { RunBus } from '../src/platform/sse.js';
import { ReviewRunExecutor } from '../src/modules/reviews/run-executor.js';
import { DiffLoader } from '../src/modules/reviews/diff-loader.js';
import type { ReviewPull, ReviewRepoRef } from '../src/modules/reviews/domain.js';
import type {
  DiffSource,
  NewReview,
  RepoIntelReadPort,
  ReviewWritePort,
  ReviewsUnitOfWork,
  RunCompletion,
} from '../src/modules/reviews/ports.js';

/**
 * SPEC-03 T6 (AC-5..AC-8): the executor starts every agent of one request at
 * the same time, loads diff + intent once, isolates a failing agent, and still
 * fails every run when the shared diff is missing. Concurrency is proven with
 * deferred model calls (no timing): all calls must be pending before any
 * resolves. Real RunBus; no Postgres.
 */

const WS = 'ws-1';

const DIFF = `diff --git a/src/config.ts b/src/config.ts
--- a/src/config.ts
+++ b/src/config.ts
@@ -10,3 +10,4 @@
   port: 3000,
+  stripeKey: "sk_live_xxx",
   redisUrl: x,`;

const FINDING: Finding = {
  id: 'f1',
  severity: 'CRITICAL',
  category: 'security',
  title: 'Hardcoded Stripe key',
  file: 'src/config.ts',
  start_line: 11,
  end_line: 11,
  rationale: 'A live key is committed.',
  confidence: 0.9,
  kind: 'finding',
};
const REVIEW: Review = { verdict: 'request_changes', summary: 'Secret.', score: 40, findings: [FINDING] };

const PULL: ReviewPull = {
  id: 'pr-1',
  repoId: 'repo-1',
  number: 7,
  title: 'Add config',
  author: 'dev',
  base: 'main',
  headSha: 'abc123',
  body: null,
};
const REPO: ReviewRepoRef = { id: 'repo-1', owner: 'acme', name: 'api' };

function agent(name: string): Agent {
  return {
    id: `agent-${name}`,
    name,
    description: '',
    provider: 'openai',
    // the model doubles as the key the deferred provider routes on
    model: `model-${name}`,
    system_prompt: 'You review code.',
    output_schema: null,
    enabled: true,
    version: 1,
    strategy: 'single-pass',
    ci_fail_on: 'critical',
    repo_intel: true,
  };
}
const GENERAL = agent('General');
const PERF = agent('Performance');
const SEC = agent('Security');
const JOBS = [
  { agent: GENERAL, runId: 'run-general' },
  { agent: PERF, runId: 'run-perf' },
  { agent: SEC, runId: 'run-sec' },
];

/** Let every already-resolvable continuation run (no timers involved). */
async function settle() {
  for (let i = 0; i < 5; i++) await new Promise<void>((r) => setImmediate(r));
}

/** LLM whose structured calls stay pending until the test settles them. */
class DeferredLLM implements LLMProvider {
  readonly id = 'openai' as const;
  /** model → pending call */
  pending = new Map<string, { resolve: () => void; reject: (e: Error) => void }>();
  /** every structured call, in start order */
  started: string[] = [];

  async listModels(): Promise<ModelInfo[]> {
    return [];
  }
  async complete(req: CompletionRequest): Promise<CompletionResult> {
    return { text: '', model: req.model, tokensIn: 0, tokensOut: 0, costUsd: 0 };
  }
  completeStructured<T>(req: StructuredRequest<T>): Promise<StructuredResult<T>> {
    this.started.push(req.model);
    return new Promise<StructuredResult<T>>((resolve, reject) => {
      this.pending.set(req.model, {
        resolve: () =>
          resolve({
            data: req.schema.parse(REVIEW),
            model: req.model,
            tokensIn: 100,
            tokensOut: 50,
            costUsd: 0.001,
            raw: JSON.stringify(REVIEW),
            attempts: 1,
          }),
        reject,
      });
    });
  }
  async embed(texts: string[]): Promise<number[][]> {
    return texts.map(() => []);
  }
}

class FakeUow implements ReviewsUnitOfWork {
  reviews: NewReview[] = [];
  completions = new Map<string, RunCompletion>();
  traces = new Map<string, RunTrace>();
  async run<T>(work: (repos: { reviews: ReviewWritePort }) => Promise<T>): Promise<T> {
    const writes: ReviewWritePort = {
      insertReview: async (v) => {
        this.reviews.push(v);
        return { id: `review-${this.reviews.length}` };
      },
      insertFindings: async (_id, fs) => fs.map((_, i) => ({ id: `finding-${i}` })),
      markReviewed: async () => undefined,
      completeAgentRun: async (runId, v) => void this.completions.set(runId, v),
      saveRunTrace: async (runId, t) => void this.traces.set(runId, t),
    };
    return work({ reviews: writes });
  }
}

const noRepoIntel: RepoIntelReadPort = {
  getCallerSignatures: async () => [],
  getRepoMap: async () => ({ text: '', tokens: 0, cached: false, degraded: true }),
  getFileRank: async () => [],
};

function make(opts: { diffs?: DiffSource } = {}) {
  const llm = new DeferredLLM();
  const uow = new FakeUow();
  const failures = new Map<string, RunCompletion>();
  let diffLoads = 0;
  let intentCalls = 0;
  const git = new MockGitClient({ diff: DIFF });
  const real = new DiffLoader({ git: () => git, pulls: { getPrFiles: async () => [] } });
  const diffs: DiffSource = opts.diffs
    ? { load: (...a) => (diffLoads++, opts.diffs!.load(...a)) }
    : { load: (...a) => (diffLoads++, real.load(...a)) };
  const executor = new ReviewRunExecutor({
    runs: {
      completeAgentRun: async (runId, v) => void failures.set(runId, v),
      saveRunTrace: async () => undefined,
    },
    uow,
    diffs,
    llm: async () => llm,
    repoIntel: () => noRepoIntel,
    runBus: new RunBus(),
    skills: { effectiveForAgent: async () => [] },
    intent: {
      forReview: async () => {
        intentCalls++;
        return { origin: 'unavailable', reason: 'no_provider_key' };
      },
    },
    projectContext: { forRun: async () => ({ docs: [], skipped: [] }) },
    countTokens: (t) => t.length,
  });
  return { executor, llm, uow, failures, loads: () => diffLoads, intents: () => intentCalls };
}

describe('ReviewRunExecutor parallel fan-out', () => {
  it('starts every agent before any model call finishes, makes exactly one call per agent, loads diff + intent once', async () => {
    const { executor, llm, uow, loads, intents } = make();

    const run = executor.executeRuns(WS, PULL, REPO, JOBS);
    await settle();

    // AC-5: all three calls are in flight at once (a sequential loop stops at one)
    expect([...llm.started].sort()).toEqual(['model-General', 'model-Performance', 'model-Security']);

    for (const p of llm.pending.values()) p.resolve();
    await run;

    // NFR cost: N agents → N model calls
    expect(llm.started).toHaveLength(3);
    // AC-6: shared pre-work once
    expect(loads()).toBe(1);
    expect(intents()).toBe(1);
    expect(uow.reviews.map((r) => r.runId).sort()).toEqual(['run-general', 'run-perf', 'run-sec']);
    expect([...uow.completions.values()].every((c) => c.status === 'done')).toBe(true);
  });

  it('one rejecting agent fails only its own run; the others finish done with findings', async () => {
    const { executor, llm, uow, failures } = make();

    const run = executor.executeRuns(WS, PULL, REPO, JOBS);
    await settle();
    expect(llm.pending.size).toBe(3);

    llm.pending.get('model-Performance')!.reject(new Error('provider exploded'));
    llm.pending.get('model-General')!.resolve();
    llm.pending.get('model-Security')!.resolve();
    await run;

    expect(failures.get('run-perf')).toMatchObject({ status: 'failed', error: 'provider exploded' });
    expect(failures.has('run-general')).toBe(false);
    expect(failures.has('run-sec')).toBe(false);
    expect(uow.completions.get('run-general')).toMatchObject({ status: 'done', findingsCount: 1 });
    expect(uow.completions.get('run-sec')).toMatchObject({ status: 'done', findingsCount: 1 });
    expect(uow.completions.has('run-perf')).toBe(false);
  });

  it('a failing diff load fails every run with the same error and calls no model', async () => {
    const { executor, llm, failures, uow } = make({
      diffs: {
        load: async () => {
          throw new Error('clone failed');
        },
      },
    });

    await executor.executeRuns(WS, PULL, REPO, JOBS);

    expect(llm.started).toEqual([]);
    expect(uow.reviews).toEqual([]);
    expect([...failures.keys()].sort()).toEqual(['run-general', 'run-perf', 'run-sec']);
    for (const c of failures.values()) {
      expect(c.status).toBe('failed');
      expect(c.error).toBe('Failed to load PR diff: clone failed');
    }
  });

  it('an empty diff fails every run with the same error and calls no model', async () => {
    const empty: UnifiedDiff = { raw: '', files: [] };
    const { executor, llm, failures } = make({ diffs: { load: async () => empty } });

    await executor.executeRuns(WS, PULL, REPO, JOBS);

    expect(llm.started).toEqual([]);
    const errors = new Set([...failures.values()].map((c) => c.error));
    expect(failures.size).toBe(3);
    expect(errors.size).toBe(1);
    expect([...failures.values()].every((c) => c.status === 'failed')).toBe(true);
  });
});
