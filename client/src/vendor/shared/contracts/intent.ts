import { z } from 'zod';
import { Intent } from './brief.js';

/**
 * M3 intent layer: what a PR is for, derived before review from the PR's own
 * text, linked issues and linked plans/specs. `Intent` (brief.ts) keeps its
 * field names; this file adds provenance, confidence and the API shapes.
 */

export const IntentConfidence = z.enum(['high', 'medium', 'low']);
export type IntentConfidence = z.infer<typeof IntentConfidence>;

export const IntentSourceKind = z.enum([
  'title',
  'description',
  'files',
  'issue',
  'pull',
  'repo_doc',
  'changed_doc',
  'github_doc',
  'gist',
  'web_doc',
]);
export type IntentSourceKind = z.infer<typeof IntentSourceKind>;

export const IntentSourceStatus = z.enum(['used', 'truncated', 'unavailable']);
export type IntentSourceStatus = z.infer<typeof IntentSourceStatus>;

/** One attempted input of the classifier, with what happened to it. */
export const IntentSource = z.object({
  id: z.string(),
  kind: IntentSourceKind,
  ref: z.string(),
  title: z.string().nullish(),
  status: IntentSourceStatus,
  chars: z.number().int().nonnegative(),
  reason: z.string().nullish(),
});
export type IntentSource = z.infer<typeof IntentSource>;

/** A referenced source that could not be read; repeats the `unavailable` sources. */
export const MissingContext = z.object({
  ref: z.string(),
  reason: z.string(),
});
export type MissingContext = z.infer<typeof MissingContext>;

export const IntentStatus = z.enum(['none', 'deriving', 'ready', 'stale', 'failed']);
export type IntentStatus = z.infer<typeof IntentStatus>;

/** Structured output of the intent classifier model. */
export const IntentClassification = Intent.extend({
  sources_used: z.array(z.string()),
  notes: z.string().nullish(),
  confidence: IntentConfidence.nullish(),
});
export type IntentClassification = z.infer<typeof IntentClassification>;

/** Intent persisted for a PR (the Intent plus provenance and cost). */
export const PrIntentRecord = Intent.extend({
  pr_id: z.string(),
  confidence: IntentConfidence,
  sources: z.array(IntentSource),
  missing_context: z.array(MissingContext),
  notes: z.string().nullish(),
  head_sha: z.string(),
  provider: z.string(),
  model: z.string(),
  tokens_in: z.number().int().nonnegative(),
  tokens_out: z.number().int().nonnegative(),
  cost_usd: z.number().nullable(),
  derived_at: z.string(),
});
export type PrIntentRecord = z.infer<typeof PrIntentRecord>;

/** Why a derivation failed: a fixed code, never provider text (the detail stays in the server log). */
export const IntentFailureReason = z.enum([
  'no_provider_key',
  'provider_error',
  'timeout',
  'invalid_output',
  'github_unavailable',
  'internal',
]);
export type IntentFailureReason = z.infer<typeof IntentFailureReason>;

/** `GET /pulls/:id/intent`. `intent` is a record only when status is ready/stale, null otherwise. */
export const PrIntentResponse = z.discriminatedUnion('status', [
  z.object({ status: z.literal(IntentStatus.enum.ready), intent: PrIntentRecord }),
  z.object({ status: z.literal(IntentStatus.enum.stale), intent: PrIntentRecord }),
  z.object({ status: z.literal(IntentStatus.enum.none), intent: z.null() }),
  z.object({ status: z.literal(IntentStatus.enum.deriving), intent: z.null() }),
  z.object({ status: z.literal(IntentStatus.enum.failed), intent: z.null(), reason: IntentFailureReason }),
]);
export type PrIntentResponse = z.infer<typeof PrIntentResponse>;
