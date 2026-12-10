/** Pure constants of the PR Brief feature (SPEC-02). */

/** Whole model input (system + user messages), in tokens of the run-trace tokenizer. AC-38. */
export const BRIEF_TOKEN_BUDGET = 8_000;

/** The request stops waiting for the model after this long. AC-70. */
export const BRIEF_TIMEOUT_MS = 60_000;

/** Caps applied after validation, in the model's order. AC-48. */
export const MAX_RISKS = 6;
export const MAX_REVIEW_FOCUS = 8;

/** Model-written text caps, in characters. AC-49. */
export const MAX_SUMMARY_CHARS = 600;
export const MAX_RISK_TITLE_CHARS = 120;
export const MAX_RISK_EXPLANATION_CHARS = 1_000;
export const MAX_FOCUS_REASON_CHARS = 300;

/** Marker the budget appends to a section it had to cut. */
export const TRUNCATED_MARK = '[truncated]';

import type { BlastRadiusResponse, Intent, SmartDiffRole } from '@devdigest/shared';

/** A changed file as the brief sees it: counts and role only, never a patch. */
export interface BriefFile {
  path: string;
  additions: number;
  deletions: number;
  role: SmartDiffRole;
}

/**
 * The computed facts the model input is built from (AC-31). `files` are in Smart Diff order,
 * `blast.downstream` is already ranked; `null` marks an input that was not available.
 */
export interface BriefFacts {
  title: string;
  description: string;
  linkedIssue: { title: string; body: string } | null;
  intent: Intent | null;
  blast: BlastRadiusResponse | null;
  files: BriefFile[];
  docs: { path: string; text: string }[];
}
