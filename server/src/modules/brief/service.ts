import { PrBriefRecord } from '@devdigest/shared';
import type { BriefFailureReason, BriefInput, PrBriefResponse, Provider } from '@devdigest/shared';
import { generateBrief, LlmTimeoutError, StructuredOutputError } from '@devdigest/reviewer-core';
import { ConfigError, NotFoundError } from '../../platform/errors.js';
import { TimeoutError, withTimeout } from '../../platform/resilience.js';
import { resolveFeatureModel } from '../settings/feature-models.js';
import { validateAnswer } from './answer.js';
import { fitToBudget } from './budget.js';
import { BRIEF_TIMEOUT_MS, BRIEF_TOKEN_BUDGET } from './domain.js';
import { BriefGenerationError } from './errors.js';
import { collectFacts } from './facts.js';
import type { BriefDeps, BriefLogger } from './ports.js';

/** What the single `llm_call: risk_brief` line reports; filled in as the generation progresses. */
interface CallMeta {
  provider: string | null;
  model: string | null;
  tokensIn: number | null;
  tokensOut: number | null;
  costUsd: number | null;
  attempts: number | null;
  sections: { id: string; tokens: number }[];
  truncated: string[];
  dropped: { risks: number; risk_refs: number; review_focus: number } | null;
  abandonedCallPending: boolean;
}

/** Maps a failure of the provider call itself (as opposed to preparing or storing) to a reason. */
function callFailure(err: unknown): BriefFailureReason {
  if (err instanceof ConfigError) return 'no_provider_key';
  if (err instanceof StructuredOutputError) return 'invalid_output';
  if (err instanceof TimeoutError || err instanceof LlmTimeoutError) return 'timeout';
  return 'provider_error';
}

/**
 * PR Brief use case: one cached brief per PR, generated only on an explicit request from facts
 * that already exist. `get` never calls a model.
 */
export class BriefService {
  /** One generation per PR at a time; every caller joins it. */
  private readonly inflight = new Map<string, Promise<PrBriefResponse>>();
  /**
   * Provider calls whose wait timed out and that are still running. There is no abort, so a retry
   * is refused while one is pending instead of paying for an overlapping call.
   */
  private readonly abandoned = new Map<string, Promise<void>>();

  constructor(private readonly deps: BriefDeps) {}

  isGenerating(prId: string): boolean {
    return this.inflight.has(prId);
  }

  async get(workspaceId: string, prId: string, log?: BriefLogger): Promise<PrBriefResponse> {
    const found = await this.deps.pulls.findPull(workspaceId, prId);
    if (!found) throw new NotFoundError('Pull request not found');

    const raw = await this.deps.store.get(prId);
    let brief: PrBriefRecord | null = null;
    if (raw !== null && raw !== undefined) {
      const parsed = PrBriefRecord.safeParse(raw);
      if (parsed.success) brief = parsed.data;
      else log?.warn({ prId, issues: parsed.error.issues.length }, 'stored brief does not match the contract; treated as none');
    }
    if (this.inflight.has(prId)) return { status: 'generating', brief };
    if (!brief) return { status: 'none', brief: null };
    return { status: brief.head_sha === found.pull.headSha ? 'ready' : 'stale', brief };
  }

  /** Starts a generation or joins the one in flight; registered synchronously so callers dedupe. */
  async generate(workspaceId: string, prId: string, log?: BriefLogger): Promise<PrBriefResponse> {
    const found = await this.deps.pulls.findPull(workspaceId, prId);
    if (!found) throw new NotFoundError('Pull request not found');
    const existing = this.inflight.get(prId);
    if (existing) return existing;
    const run = this.execute(workspaceId, prId, log).finally(() => this.inflight.delete(prId));
    this.inflight.set(prId, run);
    return run;
  }

  private async execute(workspaceId: string, prId: string, log?: BriefLogger): Promise<PrBriefResponse> {
    const started = Date.now();
    const meta: CallMeta = {
      provider: null,
      model: null,
      tokensIn: null,
      tokensOut: null,
      costUsd: null,
      attempts: null,
      sections: [],
      truncated: [],
      dropped: null,
      abandonedCallPending: false,
    };
    let failure: { reason: BriefFailureReason; errorName: string } | null = null;
    try {
      return await this.run(workspaceId, prId, meta);
    } catch (err) {
      const error = err instanceof BriefGenerationError ? err : new BriefGenerationError('internal');
      failure = { reason: error.reason, errorName: err instanceof Error ? err.name : 'unknown' };
      throw error;
    } finally {
      // Metadata only: never PR, issue, document or answer text, and never an error message.
      log?.info(
        {
          prId,
          provider: meta.provider,
          model: meta.model,
          tokensIn: meta.tokensIn,
          tokensOut: meta.tokensOut,
          costUsd: meta.costUsd,
          attempts: meta.attempts,
          durationMs: Date.now() - started,
          sections: meta.sections,
          truncated: meta.truncated,
          dropped: meta.dropped,
          ...(failure ? { reason: failure.reason, errorName: failure.errorName } : {}),
          ...(meta.abandonedCallPending ? { abandonedCallPending: true } : {}),
        },
        'llm_call: risk_brief',
      );
    }
  }

  private async run(workspaceId: string, prId: string, meta: CallMeta): Promise<PrBriefResponse> {
    if (this.abandoned.has(prId)) {
      meta.abandonedCallPending = true;
      throw new BriefGenerationError('timeout');
    }

    const { facts, statuses, allowedFiles } = await collectFacts(this.deps, workspaceId, prId);
    const choice = await resolveFeatureModel(this.deps.settings, workspaceId, 'risk_brief');
    meta.provider = choice.provider;
    meta.model = choice.model;

    const unavailable = statuses.flatMap((s) => (s.status === 'missing' && s.reason ? [{ input: s.input, reason: s.reason }] : []));
    const fit = fitToBudget(facts, this.deps.countTokens, BRIEF_TOKEN_BUDGET, unavailable);
    if (!fit.ok) throw new BriefGenerationError(fit.reason);
    meta.sections = fit.sections.map((s) => ({ id: s.id, tokens: this.deps.countTokens(s.text) }));
    meta.truncated = fit.statuses.filter((s) => s.status === 'truncated').map((s) => s.input);

    const llm = await this.deps.llm(choice.provider as Provider).catch((err: unknown) => {
      throw new BriefGenerationError(err instanceof ConfigError ? 'no_provider_key' : 'provider_error');
    });

    const call = generateBrief({ llm, model: choice.model, messages: fit.messages, timeoutMs: BRIEF_TIMEOUT_MS });
    let result;
    try {
      result = await withTimeout(call, BRIEF_TIMEOUT_MS);
    } catch (err) {
      if (err instanceof TimeoutError) this.abandon(prId, call);
      throw new BriefGenerationError(callFailure(err));
    }
    meta.tokensIn = result.tokensIn;
    meta.tokensOut = result.tokensOut;
    meta.costUsd = result.costUsd;
    meta.attempts = result.attempts ?? null;

    const validated = validateAnswer(result.data, allowedFiles);
    meta.dropped = validated.dropped;

    // The head SHA the brief is for is read after the call (D2): the PR may have moved meanwhile.
    const head = await this.deps.pulls.findPull(workspaceId, prId);
    if (!head) throw new NotFoundError('Pull request not found');

    const sentDocs = fit.sections.filter((s) => s.id.startsWith('doc:')).length;
    const inputs: BriefInput[] = fit.statuses.map((b) => {
      const fact = statuses.find((s) => s.input === b.input);
      if (fact && fact.status !== 'used') {
        return { input: b.input, status: fact.status, ...(fact.reason ? { reason: fact.reason } : {}), tokens: 0 };
      }
      return { input: b.input, status: b.status === 'truncated' ? 'truncated' : 'used', tokens: b.tokens };
    });

    const record = PrBriefRecord.parse({
      summary: validated.summary,
      intent: facts.intent,
      blast: facts.blast,
      risks: { risks: validated.risks },
      review_focus: validated.review_focus,
      head_sha: head.pull.headSha,
      generated_at: this.deps.now().toISOString(),
      provider: choice.provider,
      model: choice.model,
      tokens_in: result.tokensIn,
      tokens_out: result.tokensOut,
      cost_usd: result.costUsd,
      inputs,
      spec_paths: facts.docs.slice(0, sentDocs).map((d) => d.path),
      dropped: validated.dropped,
    });
    await this.deps.store.save(prId, record);
    return { status: 'ready', brief: record };
  }

  /** The wait timed out but the provider call may still be running: remember it until it settles. */
  private abandon(prId: string, call: Promise<unknown>): void {
    const pending: Promise<void> = call.then(
      () => undefined,
      () => undefined,
    );
    const tracked = pending.then(() => {
      if (this.abandoned.get(prId) === tracked) this.abandoned.delete(prId);
    });
    this.abandoned.set(prId, tracked);
  }
}
