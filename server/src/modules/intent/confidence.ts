import type { IntentConfidence, IntentSource, MissingContext } from '@devdigest/shared';
import { stripTemplate } from './budget.js';

/**
 * Confidence is decided by code from what was actually read; the model can only
 * lower it (`finalConfidence = min`). Pure.
 */
const MEANINGFUL_CHARS = 80;
const ORDER: IntentConfidence[] = ['low', 'medium', 'high'];

export interface ConfidenceInput {
  /** The raw PR body; template boilerplate is stripped here. */
  description: string;
  sources: IntentSource[];
  missing: MissingContext[];
  /** Canonical refs flagged `key` (Spec:/Plan: lines, closing keywords). */
  keyRefs: string[];
}

export function codeConfidence(input: ConfidenceInput): IntentConfidence {
  const keys = new Set(input.keyRefs);
  if (input.missing.some((m) => keys.has(m.ref))) return 'low';
  if (input.sources.some((s) => s.status !== 'unavailable')) return 'high';
  return stripTemplate(input.description).length >= MEANINGFUL_CHARS ? 'medium' : 'low';
}

export function finalConfidence(code: IntentConfidence, model?: IntentConfidence | null): IntentConfidence {
  if (!model) return code;
  return ORDER[Math.min(ORDER.indexOf(code), ORDER.indexOf(model))]!;
}
