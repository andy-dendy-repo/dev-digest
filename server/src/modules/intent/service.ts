import { IntentFailureReason } from '@devdigest/shared';
import type {
  IntentSource,
  LinkedRef,
  MissingContext,
  PrIntentRecord,
  PrIntentResponse,
  Provider,
} from '@devdigest/shared';
import { buildIntentPrompt, deriveIntent, LlmTimeoutError, StructuredOutputError, type ReviewIntent } from '@devdigest/reviewer-core';
import { defaultFeatureModel, resolveFeatureModel } from '../settings/feature-models.js';
import { ConfigError, ExternalServiceError, NotFoundError } from '../../platform/errors.js';
import { TimeoutError } from '../../platform/resilience.js';
import { applyBudget } from './budget.js';
import { codeConfidence, finalConfidence } from './confidence.js';
import type {
  ForReviewResult,
  IntentLogger,
  IntentPeek,
  IntentPort,
  IntentPullContext,
  IntentServiceDeps,
} from './ports.js';
import { changedDocRefs, parseReferences } from './references.js';
import { resolveReferences } from './resolvers.js';

const CLASSIFIER_TIMEOUT_MS = 60_000;
const MAX_LOG_TEXT = 300;

/** A derivation never rejects: it ends in a stored record or a short safe reason. */
type Outcome = { ok: true; record: PrIntentRecord } | { ok: false; reason: IntentFailureReason };

const DERIVING: PrIntentResponse = { status: 'deriving', intent: null };

/** The classifier call failed (as opposed to loading/resolving/storing); keeps the original on `cause`. */
class ClassifierCallError extends Error {
  constructor(cause: unknown) {
    super(cause instanceof Error ? cause.message : String(cause), { cause });
    this.name = 'ClassifierCallError';
  }
}

/** Log text: whitespace collapsed, key/token-looking strings masked, capped. Never sent to clients. */
function safeLogText(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  return raw
    .replace(/\s+/g, ' ')
    .replace(/\b(?:sk|pk|key|token)[-_][\w-]{6,}/gi, '[redacted]')
    .replace(/\bgh[pousr]_[A-Za-z0-9]+/g, '[redacted]')
    .replace(/\bgithub_pat_[A-Za-z0-9_]+/g, '[redacted]')
    .slice(0, MAX_LOG_TEXT);
}

/** Maps a caught error to the fixed code the API exposes. */
function failureReason(err: unknown): IntentFailureReason {
  if (err instanceof ClassifierCallError) {
    // Classifier phase only: the phase decides, not the class (an adapter's ExternalServiceError is a provider error here).
    const inner = err.cause;
    if (inner instanceof ConfigError) return 'no_provider_key';
    if (inner instanceof StructuredOutputError) return 'invalid_output';
    if (inner instanceof TimeoutError || inner instanceof LlmTimeoutError) return 'timeout';
    return 'provider_error';
  }
  // Preparation/store phase. Resolvers already turn per-source GitHub failures (incl. "not
  // connected") into missing_context, so only a failure loading the PR itself lands here.
  // A ConfigError here comes from settings (e.g. feature-model resolution), not GitHub.
  if (err instanceof ExternalServiceError) return 'github_unavailable';
  if (err instanceof TimeoutError) return 'timeout';
  return 'internal';
}

const storedReason = (code: string): IntentFailureReason => {
  const parsed = IntentFailureReason.safeParse(code);
  return parsed.success ? parsed.data : 'internal';
};

/** A reference for logs: query string and fragment (where tokens live) removed. */
const stripQuery = (ref: string): string => ref.split(/[?#]/, 1)[0] ?? '';

const toReviewIntent = (r: PrIntentRecord): ReviewIntent => ({
  intent: r.intent,
  in_scope: r.in_scope,
  out_of_scope: r.out_of_scope,
  confidence: r.confidence,
});

const linkedIssueRef = (l: LinkedRef): string => `https://github.com/${l.owner}/${l.repo}/issues/${l.number}`;

export class IntentService implements IntentPort {
  /** One derivation per PR at a time; every caller joins it. */
  private readonly inflight = new Map<string, Promise<Outcome>>();

  constructor(private readonly deps: IntentServiceDeps) {}

  async get(workspaceId: string, prId: string, log?: IntentLogger): Promise<PrIntentResponse> {
    const ctx = await this.context(workspaceId, prId);
    if (this.inflight.has(prId)) return DERIVING;
    const row = await this.deps.store.get(prId);
    if (!row) {
      void this.start(workspaceId, ctx, log);
      return DERIVING;
    }
    if (row.status === 'failed') return { status: 'failed', intent: null, reason: storedReason(row.error) };
    return { status: row.record.head_sha === ctx.headSha ? 'ready' : 'stale', intent: row.record };
  }

  async peek(workspaceId: string, prId: string): Promise<IntentPeek> {
    const ctx = await this.context(workspaceId, prId);
    if (this.inflight.has(prId)) return { status: 'deriving' };
    const row = await this.deps.store.get(prId);
    if (!row) return { status: 'none' };
    if (row.status === 'failed') return { status: 'failed' };
    const { intent, in_scope, out_of_scope } = row.record;
    return {
      status: row.record.head_sha === ctx.headSha ? 'ready' : 'stale',
      intent: { intent, in_scope, out_of_scope },
    };
  }

  async rederive(workspaceId: string, prId: string, log?: IntentLogger): Promise<PrIntentResponse> {
    const ctx = await this.context(workspaceId, prId);
    void this.start(workspaceId, ctx, log);
    return DERIVING;
  }

  async forReview(workspaceId: string, prId: string, log?: IntentLogger): Promise<ForReviewResult> {
    const ctx = await this.context(workspaceId, prId);
    if (!this.inflight.has(prId)) {
      const row = await this.deps.store.get(prId);
      if (row?.status === 'ready') {
        return {
          intent: toReviewIntent(row.record),
          record: row.record,
          origin: row.record.head_sha === ctx.headSha ? 'stored' : 'stale',
        };
      }
    }
    const outcome = await this.start(workspaceId, ctx, log);
    if (!outcome.ok) return { origin: 'unavailable', reason: outcome.reason };
    return { intent: toReviewIntent(outcome.record), record: outcome.record, origin: 'derived' };
  }

  private async context(workspaceId: string, prId: string): Promise<IntentPullContext> {
    const ctx = await this.deps.store.getPullContext(workspaceId, prId);
    if (!ctx) throw new NotFoundError('Pull request not found');
    return ctx;
  }

  /** Starts a derivation, or joins the one in flight. Registered synchronously, so callers dedupe. */
  private start(workspaceId: string, ctx: IntentPullContext, log?: IntentLogger): Promise<Outcome> {
    const existing = this.inflight.get(ctx.id);
    if (existing) return existing;
    const run = this.derive(workspaceId, ctx, log).finally(() => this.inflight.delete(ctx.id));
    this.inflight.set(ctx.id, run);
    return run;
  }

  private async derive(workspaceId: string, ctx: IntentPullContext, log?: IntentLogger): Promise<Outcome> {
    let choice = defaultFeatureModel('review_intent');
    try {
      choice = await resolveFeatureModel(this.deps.settings, workspaceId, 'review_intent');
      return { ok: true, record: await this.classify(ctx, choice, log) };
    } catch (err) {
      const reason = failureReason(err);
      log?.warn(
        { prId: ctx.id, provider: choice.provider, model: choice.model, reason, error: safeLogText(err) },
        'intent derivation failed',
      );
      try {
        await this.deps.store.saveFailed({
          prId: ctx.id,
          headSha: ctx.headSha,
          provider: choice.provider,
          model: choice.model,
          error: reason,
        });
      } catch (saveErr) {
        log?.error({ prId: ctx.id, error: safeLogText(saveErr) }, 'saving failed intent row failed');
      }
      return { ok: false, reason };
    }
  }

  /** Load → resolve references → budget → classify → confidence → store. Throws on any failure. */
  private async classify(
    ctx: IntentPullContext,
    choice: { provider: Provider; model: string },
    log?: IntentLogger,
  ): Promise<PrIntentRecord> {
    const started = Date.now();
    const body = ctx.body ?? '';

    const refs = [
      ...parseReferences(body, { owner: ctx.repo.owner, repo: ctx.repo.name, prNumber: ctx.number }),
      ...changedDocRefs(ctx.files.map((f) => f.path)),
    ];
    const resolution = await resolveReferences(
      refs,
      { repo: ctx.repo, prNumber: ctx.number, headSha: ctx.headSha, linkedRefs: ctx.linkedRefs },
      this.deps.resolvers,
    );

    // Read issues/docs appear in `resolution` in the order of their `issue-N` / `doc-N` source ids.
    const readIds = (group: 'issue' | 'doc'): string[] =>
      resolution.sources.filter((s) => s.id.startsWith(`${group}-`) && s.status !== 'unavailable').map((s) => s.id);
    const issueIds = readIds('issue');
    const docIds = readIds('doc');
    const budget = applyBudget({
      title: ctx.title,
      description: body,
      issues: resolution.issues.map((i, n) => ({ id: issueIds[n]!, title: i.title, body: i.body })),
      docs: resolution.docs.map((d, n) => ({ id: docIds[n]!, ref: d.ref, text: d.text })),
      files: ctx.files.map((f) => ({ path: f.path, additions: f.additions, deletions: f.deletions, patch: f.patch ?? '' })),
    });
    const cut = new Set(budget.truncated);
    const sources: IntentSource[] = resolution.sources.map((s) =>
      s.status === 'used' && cut.has(s.id) ? { ...s, status: 'truncated' } : s,
    );
    const missing: MissingContext[] = resolution.missing;

    const prompt = buildIntentPrompt({ ...budget.input, missing });
    const llm = await this.deps.llm(choice.provider).catch((err: unknown) => {
      throw new ClassifierCallError(err);
    });
    const derived = await deriveIntent({
      llm,
      model: choice.model,
      prompt,
      sentIds: prompt.sections.map((s) => s.id),
      timeoutMs: CLASSIFIER_TIMEOUT_MS,
    }).catch((err: unknown) => {
      throw new ClassifierCallError(err);
    });

    const keyRefs = [...refs.filter((r) => r.key).map((r) => r.ref), ...ctx.linkedRefs.map(linkedIssueRef)];
    const confidence = finalConfidence(
      codeConfidence({ description: body, sources, missing, keyRefs }),
      derived.classification.confidence,
    );
    const record: PrIntentRecord = {
      pr_id: ctx.id,
      intent: derived.classification.intent,
      in_scope: derived.classification.in_scope,
      out_of_scope: derived.classification.out_of_scope,
      confidence,
      sources,
      missing_context: missing,
      notes: derived.classification.notes ?? null,
      head_sha: ctx.headSha,
      provider: choice.provider,
      model: choice.model,
      tokens_in: derived.tokensIn,
      tokens_out: derived.tokensOut,
      cost_usd: derived.costUsd,
      derived_at: new Date().toISOString(),
    };
    await this.deps.store.saveReady(record);

    // Metadata only: never a source body, a hunk line or a full reference URL.
    log?.info(
      {
        prId: ctx.id,
        sections: prompt.sections.map((s) => ({ id: s.id, tokens: this.deps.countTokens(s.text) })),
        provider: choice.provider,
        model: choice.model,
        tokensIn: derived.tokensIn,
        tokensOut: derived.tokensOut,
        costUsd: derived.costUsd,
        sources: sources.map((s) => ({ id: s.id, status: s.status })),
        missing_context: missing.map((m) => ({ ref: stripQuery(m.ref), reason: m.reason })),
        durationMs: Date.now() - started,
      },
      'llm_call: intent_classifier',
    );
    return record;
  }
}
