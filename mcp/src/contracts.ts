import * as z from 'zod/v4';

/**
 * This package's own view of the DevDigest API responses.
 *
 * It is deliberately NOT `@devdigest/shared`. The MCP SDK requires zod 4 and
 * the shared contracts are written against zod 3.25, so aliasing them here
 * would type-check zod-3 schemas under zod 4. The cost is that these schemas
 * are a second, partial description of the same API, which can drift — which
 * is what `test/api-contract.it.test.ts` exists to catch.
 *
 * Two rules keep the drift survivable:
 *   - describe only the fields the tools actually surface;
 *   - stay tolerant — unknown keys are ignored (zod strips by default) and
 *     anything the server types as nullable is `.nullish()` here, because the
 *     server contracts use `.nullable()` and `.nullish()` fairly freely.
 */

export const ApiAgent = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string(),
  model: z.string(),
  enabled: z.boolean(),
  skill_count: z.number().nullish(),
});
export type ApiAgent = z.infer<typeof ApiAgent>;

export const ApiRepo = z.object({
  id: z.string(),
  full_name: z.string(),
  default_branch: z.string().nullish(),
});
export type ApiRepo = z.infer<typeof ApiRepo>;

export const ApiPull = z.object({
  // Nullish in the server contract; the lookup route always fills it, and the
  // resolver turns a missing id into an actionable error rather than a crash.
  id: z.string().nullish(),
  number: z.number(),
  title: z.string(),
  status: z.string().nullish(),
});
export type ApiPull = z.infer<typeof ApiPull>;

export const ApiFinding = z.object({
  id: z.string().nullish(),
  severity: z.string(),
  category: z.string(),
  title: z.string(),
  file: z.string(),
  start_line: z.number(),
  end_line: z.number(),
  rationale: z.string(),
  suggestion: z.string().nullish(),
  confidence: z.number().nullish(),
  scope: z.string().nullish(),
  dismissed_at: z.string().nullish(),
});
export type ApiFinding = z.infer<typeof ApiFinding>;

export const ApiReview = z.object({
  id: z.string(),
  run_id: z.string().nullish(),
  agent_name: z.string().nullish(),
  verdict: z.string().nullish(),
  summary: z.string().nullish(),
  score: z.number().nullish(),
  findings: z.array(ApiFinding),
});
export type ApiReview = z.infer<typeof ApiReview>;

/** `status` is `z.string().nullable()` server-side, not an enum — treat it as untrusted. */
export const ApiRunSummary = z.object({
  run_id: z.string(),
  agent_name: z.string().nullish(),
  status: z.string().nullish(),
  error: z.string().nullish(),
  score: z.number().nullish(),
  blockers: z.number().nullish(),
  findings_count: z.number().nullish(),
  duration_ms: z.number().nullish(),
  cost_usd: z.number().nullish(),
});
export type ApiRunSummary = z.infer<typeof ApiRunSummary>;

export const ApiRunTarget = z.object({
  run_id: z.string(),
  agent_id: z.string(),
  agent_name: z.string(),
});
export type ApiRunTarget = z.infer<typeof ApiRunTarget>;

/** `reviews` is always empty here: the server starts the run and returns. */
export const ApiReviewRunResponse = z.object({
  pr_id: z.string(),
  runs: z.array(ApiRunTarget),
});
export type ApiReviewRunResponse = z.infer<typeof ApiReviewRunResponse>;

export const ApiConvention = z.object({
  id: z.string(),
  rule: z.string(),
  evidence_path: z.string(),
  confidence: z.number(),
  status: z.string(),
});
export type ApiConvention = z.infer<typeof ApiConvention>;

export const ApiConventionsView = z.object({
  candidates: z.array(ApiConvention),
  last_scan_at: z.string().nullish(),
});
export type ApiConventionsView = z.infer<typeof ApiConventionsView>;

/**
 * `GET /pulls/:id/blast` — the PR's blast radius, read from the repo-intel
 * index (no model call). Described in full: every field is what the tool hands
 * the agent, and none of it is secret. `reason`/`indexed_sha` are nullable
 * server-side, so nullish here.
 */
export const ApiBlastCaller = z.object({
  name: z.string(),
  file: z.string(),
  line: z.number(),
});

export const ApiBlastDownstream = z.object({
  symbol: z.string(),
  callers: z.array(ApiBlastCaller),
  endpoints_affected: z.array(z.string()),
  crons_affected: z.array(z.string()),
  rank: z.number(),
  truncated: z.boolean(),
});

export const ApiBlastRadius = z.object({
  changed_symbols: z.array(z.object({ name: z.string(), file: z.string(), kind: z.string() })),
  downstream: z.array(ApiBlastDownstream),
  summary: z.string(),
  degraded: z.boolean(),
  reason: z.string().nullish(),
  indexed_sha: z.string().nullish(),
  limits: z.object({ max_callers_per_symbol: z.number(), bfs_depth: z.number() }),
});
export type ApiBlastRadius = z.infer<typeof ApiBlastRadius>;

/** The server's error envelope: `{ error: { code, message, details } }`. */
export const ApiErrorBody = z.object({
  error: z.object({
    code: z.string().nullish(),
    message: z.string().nullish(),
  }),
});
export type ApiErrorBody = z.infer<typeof ApiErrorBody>;

/** Run statuses that mean "this run will not change again". */
export const TERMINAL_RUN_STATUSES = new Set(['done', 'failed', 'cancelled']);

export function isTerminal(status: string | null | undefined): boolean {
  return status != null && TERMINAL_RUN_STATUSES.has(status);
}
