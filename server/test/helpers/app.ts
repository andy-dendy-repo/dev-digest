import type { LLMProvider } from '@devdigest/shared';
import { buildApp, type BuildAppOptions } from '../../src/app.js';
import type { ContainerOverrides } from '../../src/platform/container.js';
import type { IntentPort } from '../../src/modules/intent/ports.js';

/**
 * Hermetic defaults for tests that build the real app.
 *
 * The `review_intent` feature model defaults to OpenRouter, and a developer's
 * `server/.env` may hold a real `OPENROUTER_API_KEY`: a review run that is not
 * given an `intent` override would classify the PR intent with a REAL network
 * call. `buildTestApp` therefore installs
 *   - an offline `IntentPort` (a review runs without intent), and
 *   - an `openrouter` provider that throws on any use, so a stray call fails
 *     loudly instead of reaching the network.
 * Explicit `overrides.intent` / `overrides.llm.openrouter` always win.
 */
export const offlineIntent: IntentPort = {
  forReview: async () => ({ origin: 'unavailable', reason: 'internal' }),
  get: async () => ({ status: 'deriving', intent: null }),
  rederive: async () => ({ status: 'deriving', intent: null }),
  // SPEC-02 T5: read-only; a brief generated in a hermetic app sees "intent still deriving".
  peek: async () => ({ status: 'deriving' }),
};

/** An LLM provider that must never be called: any method throws. */
export function forbiddenLlm(id: string): LLMProvider {
  const fail = (): never => {
    throw new Error(`test reached the real "${id}" LLM provider — inject a MockLLMProvider or an intent override`);
  };
  return new Proxy({ id } as unknown as LLMProvider, {
    get: (target, prop) => (prop === 'id' ? id : prop === 'then' ? undefined : prop in target ? Reflect.get(target, prop) : fail),
  });
}

export function hermeticOverrides(overrides: ContainerOverrides = {}): ContainerOverrides {
  return {
    ...overrides,
    intent: overrides.intent ?? offlineIntent,
    llm: { openrouter: forbiddenLlm('openrouter'), ...overrides.llm },
  };
}

export function buildTestApp(opts: BuildAppOptions = {}) {
  return buildApp({ ...opts, overrides: hermeticOverrides(opts.overrides) });
}
