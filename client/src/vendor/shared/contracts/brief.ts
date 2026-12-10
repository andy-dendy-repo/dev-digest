import { z } from 'zod';

/**
 * PR Brief building blocks: Intent, Blast radius, Risks, PR History,
 * Smart Diff. Composed into PrBrief.
 */

// ---- Intent ----
export const Intent = z.object({
  intent: z.string(),
  in_scope: z.array(z.string()),
  out_of_scope: z.array(z.string()),
});
export type Intent = z.infer<typeof Intent>;

// ---- Blast radius ----
export const ChangedSymbol = z.object({
  name: z.string(),
  file: z.string(),
  kind: z.string(),
});
export type ChangedSymbol = z.infer<typeof ChangedSymbol>;

export const BlastCaller = z.object({
  name: z.string(),
  file: z.string(),
  line: z.number().int(),
});
export type BlastCaller = z.infer<typeof BlastCaller>;

export const DownstreamImpact = z.object({
  symbol: z.string(),
  callers: z.array(BlastCaller),
  endpoints_affected: z.array(z.string()),
  crons_affected: z.array(z.string()),
});
export type DownstreamImpact = z.infer<typeof DownstreamImpact>;

export const BlastRadius = z.object({
  changed_symbols: z.array(ChangedSymbol),
  downstream: z.array(DownstreamImpact),
  summary: z.string(),
});
export type BlastRadius = z.infer<typeof BlastRadius>;

// ---- Risks ----
export const RiskSeverity = z.enum(['high', 'medium', 'low']);
export type RiskSeverity = z.infer<typeof RiskSeverity>;

export const Risk = z.object({
  kind: z.string(),
  title: z.string(),
  explanation: z.string(),
  severity: RiskSeverity,
  file_refs: z.array(z.string()),
});
export type Risk = z.infer<typeof Risk>;

export const Risks = z.object({
  risks: z.array(Risk),
});
export type Risks = z.infer<typeof Risks>;

// ---- PR History ----
export const PrHistoryItem = z.object({
  pr_number: z.number().int(),
  title: z.string(),
  merged_at: z.string(),
  author: z.string(),
  files_overlap: z.array(z.string()),
  notes: z.string(),
});
export type PrHistoryItem = z.infer<typeof PrHistoryItem>;

export const PrHistory = z.object({
  history: z.array(PrHistoryItem),
});
export type PrHistory = z.infer<typeof PrHistory>;

// ---- Smart Diff ----
export const SmartDiffRole = z.enum(['core', 'tests', 'wiring', 'docs', 'boilerplate']);
export type SmartDiffRole = z.infer<typeof SmartDiffRole>;

export const SmartDiffFile = z.object({
  path: z.string(),
  pseudocode_summary: z.string().nullish(),
  additions: z.number().int(),
  deletions: z.number().int(),
  finding_lines: z.array(z.number().int()),
});
export type SmartDiffFile = z.infer<typeof SmartDiffFile>;

export const SmartDiffGroup = z.object({
  role: SmartDiffRole,
  files: z.array(SmartDiffFile),
});
export type SmartDiffGroup = z.infer<typeof SmartDiffGroup>;

export const ProposedSplit = z.object({
  name: z.string(),
  files: z.array(z.string()),
});
export type ProposedSplit = z.infer<typeof ProposedSplit>;

export const SmartDiff = z.object({
  groups: z.array(SmartDiffGroup),
  split_suggestion: z.object({
    too_big: z.boolean(),
    total_lines: z.number().int(),
    proposed_splits: z.array(ProposedSplit),
  }),
});
export type SmartDiff = z.infer<typeof SmartDiff>;

// ---- Composed PR Brief (pr_brief.json) ----
/** One "read this first" pointer: a file of the PR (or its blast map) and a line in it. */
export const ReviewFocusItem = z.object({
  file: z.string(),
  line: z.number().int().min(1),
  reason: z.string(),
});
export type ReviewFocusItem = z.infer<typeof ReviewFocusItem>;

export const PrBrief = z.object({
  summary: z.string(),
  /** Facts the brief was built from; null when that input was missing. */
  intent: Intent.nullable(),
  blast: BlastRadius.nullable(),
  risks: Risks,
  review_focus: z.array(ReviewFocusItem),
  /** Not filled by the brief feature (prior PRs are out of scope). */
  history: PrHistory.optional(),
});
export type PrBrief = z.infer<typeof PrBrief>;

// ---- Brief inputs: what the model was given, and what was not available ----
export const BriefInputName = z.enum([
  'title',
  'description',
  'linked_issue',
  'intent',
  'blast_radius',
  'diff_stats',
  'project_context',
]);
export type BriefInputName = z.infer<typeof BriefInputName>;

export const BriefInputStatus = z.enum(['used', 'truncated', 'missing', 'empty']);
export type BriefInputStatus = z.infer<typeof BriefInputStatus>;

/** Why an input is `missing`: codes only, never text. */
export const BriefInputReason = z.enum([
  'not_derived',
  'deriving',
  'derivation_failed',
  'flag_off',
  'index_failed',
  'index_partial',
  'repo_too_large',
  'no_data',
  'unavailable',
  'github_unreachable',
]);
export type BriefInputReason = z.infer<typeof BriefInputReason>;

export const BriefInput = z.object({
  input: BriefInputName,
  status: BriefInputStatus,
  reason: BriefInputReason.nullish(),
  tokens: z.number().int(),
});
export type BriefInput = z.infer<typeof BriefInput>;

/** A stored brief: the content plus how and for which head SHA it was made. */
export const PrBriefRecord = PrBrief.extend({
  head_sha: z.string(),
  generated_at: z.string(),
  provider: z.string(),
  model: z.string(),
  tokens_in: z.number().int(),
  tokens_out: z.number().int(),
  /** null when the cost is unknown. */
  cost_usd: z.number().nullable(),
  inputs: z.array(BriefInput),
  /** Project-context documents that were sent, after budget cuts. */
  spec_paths: z.array(z.string()),
  dropped: z.object({
    risks: z.number().int(),
    risk_refs: z.number().int(),
    review_focus: z.number().int(),
  }),
});
export type PrBriefRecord = z.infer<typeof PrBriefRecord>;

export const PrBriefStatus = z.enum(['none', 'generating', 'ready', 'stale']);
export type PrBriefStatus = z.infer<typeof PrBriefStatus>;

/** `GET|POST /pulls/:id/brief`. */
export const PrBriefResponse = z.object({
  status: PrBriefStatus,
  brief: PrBriefRecord.nullable(),
});
export type PrBriefResponse = z.infer<typeof PrBriefResponse>;

/** `error.details.reason` of a failed `POST /pulls/:id/brief`. */
export const BriefFailureReason = z.enum([
  'no_provider_key',
  'timeout',
  'provider_error',
  'invalid_output',
  'input_too_large',
  'internal',
]);
export type BriefFailureReason = z.infer<typeof BriefFailureReason>;

/**
 * The model's answer. Deliberately no length, count or integer limits: those are enforced
 * after the call, so an over-long answer never triggers a paid repair retry.
 */
export const PrBriefAnswer = z.object({
  summary: z.string(),
  risks: z.array(Risk),
  review_focus: z.array(z.object({ file: z.string(), line: z.number(), reason: z.string() })),
});
export type PrBriefAnswer = z.infer<typeof PrBriefAnswer>;
