import { z } from 'zod';
import { Finding, Verdict } from './findings.js';
import { BlastRadius, DownstreamImpact, PrHistory, SmartDiff } from './brief.js';

/**
 * A2 — Review-Core API surface contracts. These extend the core
 * Review/Finding/Intent/SmartDiff contracts with the persisted/transport shapes
 * the reviewer endpoints return. A2 owns this file; the barrel re-exports it.
 *
 * Distinct from `Finding` (the raw LLM-output unit): `FindingRecord` adds the
 * persisted row identity + action timestamps so the UI can render accept/dismiss
 * state and the `review_id` it belongs to.
 */

export const FindingRecord = Finding.extend({
  review_id: z.string(),
  accepted_at: z.string().nullable(),
  dismissed_at: z.string().nullable(),
});
export type FindingRecord = z.infer<typeof FindingRecord>;

/** A persisted review with its kept findings + grounding summary. */
export const ReviewRecord = z.object({
  id: z.string(),
  pr_id: z.string(),
  agent_id: z.string().nullable(),
  run_id: z.string().nullable(),
  agent_name: z.string().nullish(),
  kind: z.enum(['summary', 'review']),
  verdict: Verdict.nullable(),
  summary: z.string().nullable(),
  score: z.number().int().nullable(),
  model: z.string().nullable(),
  grounding: z.string().nullish(),
  created_at: z.string(),
  findings: z.array(FindingRecord),
});
export type ReviewRecord = z.infer<typeof ReviewRecord>;

/**
 * Response of `POST /pulls/:id/review`. Each requested agent produces a run that
 * streams over SSE at `/runs/:runId/events`; clients subscribe per run.
 *
 * `reviews` is ALWAYS empty here: execution is fire-and-forget, so the response
 * returns before any agent has finished. Read the result afterwards from
 * `/runs/:runId/review` (one run) or `/pulls/:id/reviews` (the whole PR).
 */
export const ReviewRunTarget = z.object({
  run_id: z.string(),
  agent_id: z.string(),
  agent_name: z.string(),
});
export type ReviewRunTarget = z.infer<typeof ReviewRunTarget>;

export const ReviewRunResponse = z.object({
  pr_id: z.string(),
  runs: z.array(ReviewRunTarget),
  reviews: z.array(ReviewRecord),
  /** The parent of a 2+ agent request; null for a single agent. */
  multi_agent_run_id: z.string().nullable(),
});
export type ReviewRunResponse = z.infer<typeof ReviewRunResponse>;

/** Smart-diff response for a PR (the SmartDiff). */
export const SmartDiffResponse = SmartDiff;
export type SmartDiffResponse = z.infer<typeof SmartDiffResponse>;

// ---- M4 Blast radius ----

/** Why the blast map is incomplete (mirrors repo-intel's `DegradedReason`). */
export const DegradedReason = z.enum([
  'flag_off',
  'index_failed',
  'index_partial',
  'repo_too_large',
  'no_data',
]);
export type DegradedReason = z.infer<typeof DegradedReason>;

/** One changed symbol's downstream, plus its importance and whether the caller cap hit. */
export const BlastDownstream = DownstreamImpact.extend({
  /** Highest caller file_rank in the group (0 on the fallback path). */
  rank: z.number(),
  /** The group hit `limits.max_callers_per_symbol`. */
  truncated: z.boolean(),
});
export type BlastDownstream = z.infer<typeof BlastDownstream>;

/** `GET /pulls/:id/blast` — the PR's blast radius read from the repo-intel index. */
export const BlastRadiusResponse = BlastRadius.extend({
  downstream: z.array(BlastDownstream),
  degraded: z.boolean(),
  reason: DegradedReason.nullable(),
  /** Sha the caller line numbers belong to (the index's last indexed sha). */
  indexed_sha: z.string().nullable(),
  limits: z.object({
    max_callers_per_symbol: z.number().int(),
    bfs_depth: z.number().int(),
  }),
});
export type BlastRadiusResponse = z.infer<typeof BlastRadiusResponse>;

/** `GET /pulls/:id/history` — merged PRs that touched the same files (GitHub). */
export const PrHistoryResponse = PrHistory.extend({
  /** Set when GitHub could not be read; `history` is then empty. */
  unavailable_reason: z.string().nullable(),
});
export type PrHistoryResponse = z.infer<typeof PrHistoryResponse>;
