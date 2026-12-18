import type { Agent, PromptAssembly, Provider, Review, RunTrace, Skill, UnifiedDiff } from '@devdigest/shared';
import { reviewPullRequest, countBlockers, formatSkillBlock, type ReviewIntent } from '@devdigest/reviewer-core';
import { RunLogger } from '../../platform/run-logger.js';
import { PersistenceError } from '../../platform/errors.js';
import type { ReviewPull, ReviewRepoRef } from './domain.js';
import type { ResolvedProjectContext } from '../project-context/ports.js';
import type { Logger, Persisted, ReviewRunExecutorDeps, RunExecutor, RunJob } from './ports.js';
import { EMPTY_DIFF_ERROR, REVIEW_STRATEGY } from './constants.js';
import { ageText, taskLine } from './helpers.js';

/** Thrown by a run when the user cancels it mid-flight (between map files). */
export class RunCancelledError extends Error {
  constructor() {
    super('Run cancelled');
    this.name = 'RunCancelledError';
  }
}

export type { Logger } from './ports.js';

/** The PR intent resolved once per `executeRuns` and shared by every agent run. */
type ResolvedIntent = { intent?: ReviewIntent };

// A reduced "Review per file" — same schema as Review (the model returns a small
// Review per file; we merge findings + take the worst verdict / mean score).
export type RunOutcome = {
  review: Persisted;
  findings: Persisted[];
  grounding: string;
  raw: Review;
  costUsd: number | null;
};

/**
 * Owns the background execution of queued agent runs (extracted from
 * ReviewService). Loads the diff + intent once, then runs every agent of the
 * request in parallel, streaming events over the runBus and persisting each
 * review. Per-agent failures are isolated.
 */
export class ReviewRunExecutor implements RunExecutor {
  constructor(private readonly deps: ReviewRunExecutorDeps) {}

  /**
   * Background execution of the queued agent runs (NOT awaited by the route).
   * Loads the diff + intent once, then runs the agents in parallel, streaming events
   * over the runBus and persisting each review. Per-agent failures are isolated.
   */
  async executeRuns(
    workspaceId: string,
    pull: ReviewPull,
    repo: ReviewRepoRef,
    jobs: RunJob[],
    logger?: Logger,
  ): Promise<void> {
    // ONE logger fanned out over every queued run: shared pre-work (diff +
    // intent) is streamed into each target agent's Live Log and persisted into
    // each run's trace. Per-agent work below narrows it to a single run.
    const runLog = new RunLogger(
      this.deps.runBus,
      jobs.map((j) => j.runId),
      logger,
      { prId: pull.id },
    );

    // Pre-work failure (e.g. diff load) fails EVERY queued run. The error was
    // already emitted via runLog (fanned out → in each run's buffer); here we
    // mark the rows failed and persist the buffered log so it survives a reload.
    const failAll = async (msg: string) => {
      for (const { runId, agent } of jobs) {
        await this.deps.runs
          .completeAgentRun(runId, {
            status: 'failed',
            durationMs: 0,
            tokensIn: 0,
            tokensOut: 0,
            costUsd: null,
            findingsCount: 0,
            grounding: '0/0 passed',
            error: msg,
          })
          .catch(() => undefined);
        await this.deps.runs
          .saveRunTrace(runId, this.traceFromBuffer(runId, pull, agent, '0/0 passed'))
          .catch(() => undefined);
        this.deps.runBus.complete(runId);
      }
    };

    let diff: UnifiedDiff;
    try {
      diff = await runLog.step(
        'Loading PR diff',
        () => this.deps.diffs.load(pull, repo, (msg) => runLog.info(msg)),
        { kind: 'tool' },
      );
    } catch (err) {
      runLog.error(`Failed to load PR diff: ${(err as Error).message}`);
      await failAll(`Failed to load PR diff: ${(err as Error).message}`);
      return;
    }
    if (diff.files.length === 0) {
      // Never send an empty diff to the model: it "approves" nothing with a perfect score.
      runLog.error(EMPTY_DIFF_ERROR);
      await failAll(EMPTY_DIFF_ERROR);
      return;
    }
    runLog.info(`Diff ready — ${diff.files.length} changed file(s); starting ${jobs.length} agent run(s)`);

    const resolvedIntent = await this.resolveIntent(workspaceId, pull, runLog, logger);

    // All agents of the request start at once; one agent's failure never rejects
    // the others (runJob swallows and logs it).
    await Promise.allSettled(
      jobs.map((job) => this.runJob(workspaceId, pull, repo, diff, job, runLog, resolvedIntent, logger)),
    );
  }

  /** One agent's job: runs it and logs the outcome (failures are persisted by `runOneAgent`). */
  private async runJob(
    workspaceId: string,
    pull: ReviewPull,
    repo: ReviewRepoRef,
    diff: UnifiedDiff,
    { agent, runId }: RunJob,
    runLog: RunLogger,
    resolvedIntent: ResolvedIntent,
    logger?: Logger,
  ): Promise<void> {
    const agentStart = Date.now();
    logger?.info(
      { runId, agent: agent.name, provider: agent.provider, model: agent.model, prId: pull.id },
      `review: agent "${agent.name}" started (${agent.provider}/${agent.model})`,
    );
    try {
      const outcome = await this.runOneAgent(
        workspaceId,
        pull,
        repo,
        diff,
        agent,
        runId,
        runLog,
        resolvedIntent,
        logger,
      );
      logger?.info(
        {
          runId,
          agent: agent.name,
          findings: outcome.findings.length,
          grounding: outcome.grounding,
          costUsd: outcome.costUsd,
          durationMs: Date.now() - agentStart,
        },
        `review: agent "${agent.name}" done — ${outcome.findings.length} finding(s)`,
      );
    } catch (err) {
      // runOneAgent already persisted the failure/cancel (status + error +
      // trace) and completed the bus; here we only log at the run level.
      const cancelled = err instanceof RunCancelledError;
      logger?.[cancelled ? 'info' : 'error'](
        { runId, agent: agent.name, err: (err as Error).message, durationMs: Date.now() - agentStart },
        `review: agent "${agent.name}" ${cancelled ? 'cancelled' : 'failed'}`,
      );
    }
  }

  /** Execute a single agent's review against a PR, streaming progress. */
  private async runOneAgent(
    workspaceId: string,
    pull: ReviewPull,
    repo: ReviewRepoRef,
    diff: UnifiedDiff,
    agent: Agent,
    runId: string,
    parentLog: RunLogger,
    resolvedIntent: ResolvedIntent,
    logger?: Logger,
  ): Promise<RunOutcome> {
    const start = Date.now();
    // Narrow the fanned-out pre-work logger to THIS run; the shared diff/intent
    // events are already in this run's buffer, so the persisted trace below
    // (built from the buffer) includes them too.
    const runLog = parentLog.forRun(runId, { agent: agent.name });

    runLog.info(`Starting review with agent "${agent.name}" (${agent.provider}/${agent.model})`);

    try {
      // Resolve the agent's LLM provider. (deps.llm throws if the provider
      // key is missing — caught below and persisted as a failed run.)
      const llm = await runLog.step(
        `Resolving ${agent.provider} provider`,
        () => this.deps.llm(agent.provider as Provider),
        { kind: 'tool' },
      );

      // Per-agent repo-intel toggle (Agent editor). When an agent opts out we
      // skip all enrichment entirely so its prompt is identical to the
      // repo-intel-off baseline — independent of the global REPO_INTEL_ENABLED
      // flag, which still gates the facade internally.
      const repoIntelOn = agent.repo_intel !== false;
      if (!repoIntelOn) runLog.info('Repo intel disabled for this agent — skipping context enrichment');

      // T1.3 — callers-in-prompt. Best-effort: when repo-intel is off the facade
      // returns []; we omit the section and behavior is identical to the
      // pre-T1.3 prompt (acceptance #10).
      const callersDigest = repoIntelOn
        ? await this.buildCallersDigest(pull.repoId, diff, runLog)
        : undefined;

      // T3 — repo skeleton + "changed files are top-5%" framing. Both best-
      // effort: when repo-intel is off / unindexed the facade degrades and the
      // prompt is identical to the pre-T3 shape.
      const repoMap = repoIntelOn ? await this.buildRepoMapDigest(pull.repoId, runLog) : undefined;
      const rankNote = repoIntelOn ? await this.buildRankNote(pull.repoId, diff, runLog) : '';

      const task = taskLine(pull) + rankNote;

      // M2 — the agent's effective skills (linked + enabled for the agent AND
      // globally), in the agent's order. A disabled skill never reaches here,
      // so it is absent from the prompt, the trace and this log.
      const skills = await this.loadSkills(agent, runLog);

      // SPEC-01 — the agent's project-context documents (own + skill-attached),
      // read from this PR's repository. Best-effort: never fails the run.
      const projectContext = await this.resolveProjectContext(workspaceId, pull, agent, runLog);

      // ---- Engine: assemble → single-pass → grounding -----------------------
      // The pure review pipeline lives in @devdigest/reviewer-core (shared with
      // the CI runner). The service owns only I/O: repo-intel context resolution
      // above, and persistence + observability below.
      const outcome = await reviewPullRequest({
        systemPrompt: agent.system_prompt,
        model: agent.model,
        diff,
        llm,
        // Per-agent review strategy (configured in the Agent editor); falls back
        // to the studio default. single-pass = whole diff in one call.
        strategy: agent.strategy ?? REVIEW_STRATEGY,
        // T1.3 — pass the callers digest only when we built one. assemblePrompt
        // omits the section when this is empty/undefined.
        ...(callersDigest ? { callers: callersDigest } : {}),
        // T3 — repo skeleton, same omit-when-empty contract.
        ...(repoMap ? { repoMap } : {}),
        // PR author's description/body — untrusted; assemblePrompt wraps +
        // truncates it. Omitted when the PR has no body.
        ...(pull.body ? { prDescription: pull.body } : {}),
        // M3 — derived PR intent; without it the request and the filter are unchanged.
        ...(resolvedIntent.intent ? { intent: resolvedIntent.intent } : {}),
        ...(skills.blocks.length > 0 ? { skills: skills.blocks } : {}),
        ...(projectContext.docs.length > 0
          ? { specs: projectContext.docs.map((d) => ({ path: d.path, text: d.text })) }
          : {}),
        task,
        sessionId: `${repo.owner}/${repo.name}#${pull.number}:${agent.name}`,
        onEvent: (e) => runLog.event(e.kind, e.msg, e.data),
        checkCancelled: () => {
          if (this.deps.runBus.isCancelled(runId)) throw new RunCancelledError();
        },
      });
      const { tokensIn, tokensOut, costUsd, grounding } = outcome;
      // Same numbers the UI shows (run cost badge) — lets a price be checked
      // against this run's log and the OpenRouter dashboard.
      const costText = costUsd == null ? 'cost unknown' : `$${costUsd.toFixed(6)}`;
      runLog.info(`Usage: ${tokensIn}→${tokensOut} tokens · ${costText}`);

      const keptFindings = outcome.review.findings;
      const assembly = this.withTokens(outcome.assembly, skills.detail, projectContext);
      logger?.info(
        {
          runId,
          agent: agent.name,
          provider: agent.provider,
          model: agent.model,
          tokensIn,
          tokensOut,
          costUsd,
          section_tokens: assembly.section_tokens,
          scope_filtered: outcome.scopeFiltered,
        },
        'llm_call: review',
      );

      // Deterministic blocker count (severity ≥ the agent's gate) — the signal
      // the timeline colors on, NOT the model's self-reported verdict.
      const blockers = countBlockers(keptFindings, agent.ci_fail_on);

      // ---- Persist (ONE transaction) ----------------------------------------
      // review → findings → PR reviewed-sha → run completion → trace commit
      // together or not at all. If any write fails, nothing is left behind and
      // the catch below records the run as failed (outside the transaction).
      const { review, findingRows } = await this.deps.uow.run(async ({ reviews }) => {
        const review = await reviews.insertReview({
          workspaceId,
          prId: pull.id,
          agentId: agent.id,
          runId,
          kind: 'review',
          verdict: outcome.review.verdict,
          summary: outcome.review.summary,
          score: outcome.review.score,
          model: agent.model,
        });
        const findingRows = await reviews.insertFindings(review.id, keptFindings);
        runLog.result(`Persisted review ${review.id} with ${findingRows.length} finding(s)`);

        // Mark the commit this review ran against so the PR list can tell
        // reviewed / needs-review (head moved) / stale apart.
        await reviews.markReviewed(pull.id, pull.headSha);

        const durationMs = Date.now() - start;

        // ---- Observability: agent_runs + ONE run_traces document ------------
        await reviews.completeAgentRun(runId, {
          status: 'done',
          durationMs,
          tokensIn,
          tokensOut,
          costUsd,
          findingsCount: findingRows.length,
          grounding,
          score: outcome.review.score,
          blockers,
          error: null,
        });

        const trace: RunTrace = {
          config: {
            agent: agent.name,
            version: String(agent.version),
            provider: agent.provider,
            model: agent.model,
            pr: pull.number,
            source: 'local',
          },
          stats: {
            duration_ms: durationMs,
            tokens_in: tokensIn,
            tokens_out: tokensOut,
            cost_usd: costUsd,
            findings: findingRows.length,
            grounding,
            // Only when an intent was used; absent otherwise (no scope filter ran).
            ...(resolvedIntent.intent ? { scope_filtered: outcome.scopeFiltered } : {}),
          },
          prompt_assembly: assembly,
          tool_calls: outcome.chunks.map((c) => ({
            tool: 'review_file',
            args: c.label,
            meta: outcome.mode,
            ms: Math.round(durationMs / Math.max(outcome.chunks.length, 1)),
          })),
          raw_output: outcome.raw,
          memory_pulled: [],
          specs_read: projectContext.docs.map((d) => d.path),
          ...(projectContext.skipped.length > 0 ? { specs_skipped: projectContext.skipped } : {}),
          // Persisted log = the run's FULL event buffer (incl. shared pre-work:
          // diff load + intent), not just events recorded inside this method.
          log: runLog.logFor(runId),
        };
        runLog.info('Run complete; trace persisted');
        await reviews.saveRunTrace(runId, trace);
        return { review, findingRows };
      });
      this.deps.runBus.complete(runId);

      return { review, findings: findingRows, grounding, raw: outcome.review, costUsd };
    } catch (err) {
      // Failure/cancel: persist status + the error text + the log-so-far so the
      // run (and WHY it failed) is visible on the UI after a reload.
      const cancelled = err instanceof RunCancelledError;
      const status = cancelled ? 'cancelled' : 'failed';
      // A failed DB write arrives as a PersistenceError whose message is short
      // and safe (the UI shows `agent_runs.error`), never drizzle's
      // "Failed query: <sql> params: <trace JSON>". The full error goes to the
      // server log only.
      const msg = cancelled ? 'Cancelled by user' : (err as Error).message;
      if (err instanceof PersistenceError) {
        logger?.error({ runId, err: err.cause }, 'review: persisting the run failed');
      }
      runLog.error(cancelled ? 'Run cancelled by user' : `Run failed: ${msg}`);
      await this.deps.runs
        .completeAgentRun(runId, {
          status,
          durationMs: Date.now() - start,
          tokensIn: 0,
          tokensOut: 0,
          costUsd: null,
          findingsCount: 0,
          grounding: '0/0 passed',
          error: msg,
        })
        .catch(() => undefined);
      await this.deps.runs
        .saveRunTrace(runId, this.traceFromBuffer(runId, pull, agent, '0/0 passed', Date.now() - start))
        .catch(() => undefined);
      this.deps.runBus.complete(runId);
      throw err;
    }
  }

  /**
   * Shared pre-work: the PR's intent for the review. Never fails the run; without
   * an intent the review runs as before (no `## PR intent` section, no scope filter).
   */
  private async resolveIntent(
    workspaceId: string,
    pull: ReviewPull,
    runLog: RunLogger,
    logger?: Logger,
  ): Promise<ResolvedIntent> {
    const none: ResolvedIntent = {};
    try {
      const res = await runLog.step(
        'Resolving PR intent',
        () => this.deps.intent.forReview(workspaceId, pull.id, logger),
        { kind: 'tool' },
      );
      if (res.origin === 'unavailable') {
        runLog.info('Intent unavailable — reviewing without intent and scope filter');
        return none;
      }
      const { intent, record } = res;
      const sources = record.sources.length;
      const missing = record.missing_context.length;
      runLog.info(
        res.origin === 'derived'
          ? `Intent: derived (${record.model}, confidence ${record.confidence}, ${sources} source${sources === 1 ? '' : 's'}, ${missing} missing)`
          : res.origin === 'stale'
            ? `Intent: stale (derived for ${record.head_sha.slice(0, 7)}, ${ageText(record.derived_at)})`
            : `Intent: stored (confidence ${record.confidence}, ${sources} source${sources === 1 ? '' : 's'}, ${missing} missing)`,
      );
      return { intent };
    } catch {
      // `step` already logged the failure with its message.
      runLog.info('Intent unavailable — reviewing without intent and scope filter');
      return none;
    }
  }

  /**
   * Build a compact "Callers of changed symbols" digest for the prompt.
   *
   * Returns `undefined` when nothing should be added (flag off, no callers
   * found, or repo-intel errors) — `reviewPullRequest` omits the section in
   * that case (acceptance #10: flag off → identical prompt).
   *
   * Compact format: one bullet per caller, grouped by file. Trimmed (limit 10
   * rows per `getCallerSignatures` call) so the section stays under ~600
   * tokens even on heavy PRs.
   */
  private async buildCallersDigest(
    repoId: string,
    diff: UnifiedDiff,
    runLog: RunLogger,
  ): Promise<string | undefined> {
    const changedFiles = diff.files.map((f) => f.path);
    if (changedFiles.length === 0) return undefined;
    let rows;
    try {
      rows = await this.deps.repoIntel().getCallerSignatures(repoId, changedFiles, 10);
    } catch (err) {
      // Never let an enrichment break the run — surface only as a Live Log info.
      runLog.info(`callers digest: repoIntel failed — ${(err as Error).message}`);
      return undefined;
    }
    if (rows.length === 0) return undefined;

    const byFile = new Map<string, string[]>();
    for (const r of rows) {
      const lines = byFile.get(r.file) ?? [];
      lines.push(`- \`${r.symbol}\` — ${r.signature}`);
      byFile.set(r.file, lines);
    }
    const out: string[] = [];
    for (const [file, lines] of byFile) {
      out.push(`### ${file}`);
      out.push(...lines);
    }
    runLog.info(`callers digest: ${rows.length} caller signature(s) attached`);
    return out.join('\n');
  }

  /**
   * T3 — fetch the cached repo skeleton for the prompt's `## Repo skeleton`
   * slot. Returns `undefined` when repo-intel is off / the repo isn't indexed
   * (the facade degrades), so the prompt stays identical to the pre-T3 shape.
   */
  private async buildRepoMapDigest(
    repoId: string,
    runLog: RunLogger,
  ): Promise<string | undefined> {
    try {
      const map = await this.deps.repoIntel().getRepoMap(repoId);
      if (map.degraded || map.text.trim().length === 0) return undefined;
      runLog.info(`repo map: ${map.tokens} token(s) attached (cached=${map.cached})`);
      return map.text;
    } catch (err) {
      runLog.info(`repo map: repoIntel failed — ${(err as Error).message}`);
      return undefined;
    }
  }

  /**
   * T3 — a one-line "N of M changed files are in the top 5% most-depended-on"
   * note appended to the task framing, so the model prioritises hot core files.
   * Empty string when repo-intel is off / no changed file is hot.
   */
  private async buildRankNote(
    repoId: string,
    diff: UnifiedDiff,
    runLog: RunLogger,
  ): Promise<string> {
    const changedFiles = diff.files.map((f) => f.path);
    if (changedFiles.length === 0) return '';
    try {
      const ranks = await this.deps.repoIntel().getFileRank(repoId, changedFiles);
      if (ranks.length === 0) return '';
      const hot = ranks.filter((r) => r.percentile >= 95);
      if (hot.length === 0) return '';
      runLog.info(`file rank: ${hot.length}/${changedFiles.length} changed file(s) in top 5%`);
      return `\n\n${hot.length} of ${changedFiles.length} changed file(s) are in the top 5% most-depended-on (high blast risk) — prioritise their correctness.`;
    } catch {
      return '';
    }
  }

  /** Load + render the agent's effective skills and log them as one line. */
  private async loadSkills(
    agent: Agent,
    runLog: RunLogger,
  ): Promise<{ blocks: string[]; detail: NonNullable<PromptAssembly['skills_detail']> }> {
    const list: Skill[] = await this.deps.skills.effectiveForAgent(agent.id);
    const blocks = list.map((s) => formatSkillBlock(s));
    const detail = list.map((s, i) => ({
      id: s.id,
      name: s.name,
      version: s.version,
      tokens: this.deps.countTokens(blocks[i]!),
    }));
    runLog.info(
      detail.length === 0
        ? 'Skills: none enabled for this agent'
        : `Skills: ${detail.length} enabled — ${detail
            .map((d) => `${d.name} v${d.version} (${d.tokens} tok)`)
            .join(', ')}`,
      detail.length > 0 ? { skills: detail } : undefined,
    );
    return { blocks, detail };
  }

  /** Add per-slot token counts and the per-skill breakdown to the assembly. */
  private withTokens(
    assembly: PromptAssembly,
    skillsDetail: NonNullable<PromptAssembly['skills_detail']>,
    projectContext: ResolvedProjectContext,
  ): PromptAssembly {
    const slots = ['system', 'skills', 'memory', 'specs', 'callers', 'repo_map', 'pr_description', 'intent', 'user'] as const;
    const sectionTokens: Record<string, number> = {};
    for (const slot of slots) {
      const text = assembly[slot];
      if (typeof text === 'string' && text.length > 0) sectionTokens[slot] = this.deps.countTokens(text);
    }
    return {
      ...assembly,
      section_tokens: sectionTokens,
      ...(skillsDetail.length > 0 ? { skills_detail: skillsDetail } : {}),
      ...(projectContext.docs.length > 0
        ? {
            specs_detail: projectContext.docs.map((d) => ({
              path: d.path,
              tokens: d.tokens,
              from: d.from,
              ...(d.skillName ? { skill_name: d.skillName } : {}),
            })),
          }
        : {}),
    };
  }

  /**
   * Resolve + log the agent's project-context documents. A resolver failure is
   * logged and the run continues without context (never fails the review).
   */
  private async resolveProjectContext(
    workspaceId: string,
    pull: ReviewPull,
    agent: Agent,
    runLog: RunLogger,
  ): Promise<ResolvedProjectContext> {
    try {
      const ctx = await this.deps.projectContext.forRun(workspaceId, pull.repoId, agent.id);
      for (const s of ctx.skipped) runLog.info(`Project context: skipped ${s.path} (${s.reason})`);
      if (ctx.docs.length > 0) {
        const tokens = ctx.docs.reduce((sum, d) => sum + d.tokens, 0);
        runLog.info(`Project context: ${ctx.docs.length} document(s), ${tokens} tok`);
      }
      return ctx;
    } catch (err) {
      runLog.info(`Project context unavailable — reviewing without it (${(err as Error).message})`);
      return { docs: [], skipped: [] };
    }
  }

  /**
   * A minimal RunTrace whose `log` is the run's full SSE buffer — persisted on
   * failure/cancel (and pre-work failures) so the events (and WHY it failed)
   * survive a reload, not just the in-memory stream.
   */
  private traceFromBuffer(
    runId: string,
    pull: ReviewPull,
    agent: Agent,
    grounding: string,
    durationMs = 0,
  ): RunTrace {
    return {
      config: {
        agent: agent.name,
        version: String(agent.version),
        provider: agent.provider,
        model: agent.model,
        pr: pull.number,
        source: 'local',
      },
      stats: { duration_ms: durationMs, tokens_in: 0, tokens_out: 0, cost_usd: null, findings: 0, grounding },
      prompt_assembly: { system: agent.system_prompt, skills: null, memory: null, specs: null, user: '' },
      tool_calls: [],
      raw_output: '',
      memory_pulled: [],
      specs_read: [],
      log: this.deps.runBus.buffer(runId).map((e) => ({ t: e.t, kind: e.kind, msg: e.msg })),
    };
  }
}
