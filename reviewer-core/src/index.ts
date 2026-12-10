/**
 * @devdigest/reviewer-core — the review engine.
 *
 * Pure review logic shared by the server (local reviews in the studio) and the
 * agent-runner (CI). NO database, GitHub, or filesystem access; the only side
 * effect is an LLM call through an INJECTED LLMProvider (so it is mock-testable).
 *
 * Consumers wire it via a tsconfig path alias (`@devdigest/reviewer-core` →
 * `../reviewer-core/src`) and consume the TypeScript source directly (tsx in
 * dev, vitest in tests, @vercel/ncc bundle in the runner). The package itself
 * never emits JS — its `build` is a type-check.
 */

// Prompt assembly + prompt-injection hardening.
export {
  assemblePrompt,
  wrapUntrusted,
  formatSkillBlock,
  formatIntentBlock,
  INTENT_USAGE_RULES,
  PROJECT_CONTEXT_RULES,
  type ProjectContextDoc,
  type ReviewIntent,
  type SkillBlockInput,
  type PromptParts,
  type AssembledPrompt,
} from './prompt.js';

// Citation grounding — the mandatory mechanical gate for diff findings.
export { groundFindings, groundingSummary, type GroundingResult } from './grounding.js';

// Structured-output helpers (Zod → JSON Schema + parse-with-repair).
export {
  toJsonSchema,
  extractJson,
  parseWithRepair,
  type JsonSchema,
  type ParseResult,
} from './llm/structured.js';

// Typed LLM failures: unusable structured output, request timeout.
export { StructuredOutputError, LlmTimeoutError } from './errors.js';

// Map-reduce helpers (reduce partials, slice a file's diff).
export { reduceReviews, sliceDiff } from './review/reduce.js';

// The engine entry point: given (diff + resolved agent inputs + LLM) → grounded Review.
export {
  reviewPullRequest,
  DEFAULT_MAP_THRESHOLD_LINES,
  DEFAULT_REVIEW_MAX_RETRIES,
  type ReviewInput,
  type ReviewOutcome,
  type ReviewEvent,
  type ReviewStrategy,
  type ReviewMode,
} from './review/run.js';

// Output: grounded Review → GitHubReviewPayload (body + inline comments + event).
export {
  toReviewPayload,
  gateTriggered,
  countBlockers,
  type ToReviewOptions,
} from './output/to-review.js';

// The single OpenAI-compatible structured provider (OpenRouter), shared by the
// CI runner and the server's openrouter path. Owns session grouping + guards.
export { OpenRouterProvider, type OpenRouterProviderOptions } from './llm/openrouter.js';

// Intent layer: classifier prompt, derivation, and the scope filter (M3).
export { extractHunkHeaders } from './intent/hunks.js';
export { buildIntentPrompt, type IntentPromptInput, type IntentPrompt } from './intent/prompt.js';
export { deriveIntent, type DeriveIntentInput, type DeriveIntentResult } from './intent/derive.js';
export { applyScopeFilter } from './review/scope.js';

// PR Brief: prompt + the single structured call (SPEC-02).
export { buildBriefPrompt, BRIEF_RULES, type BriefPromptInput, type BriefPrompt } from './brief/prompt.js';
export { generateBrief, type GenerateBriefInput } from './brief/generate.js';
