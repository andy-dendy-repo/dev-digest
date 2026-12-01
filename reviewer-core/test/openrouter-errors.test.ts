import { describe, it, expect } from 'vitest';
import OpenAI from 'openai';
import { z } from 'zod';
import { LlmTimeoutError, OpenRouterProvider, StructuredOutputError } from '../src/index.js';

/** The OpenAI SDK client is private; swap its `create` for a stub (no network, no keys). */
function providerWith(create: () => Promise<unknown>) {
  const provider = new OpenRouterProvider('k', { maxRetries: 0 });
  (provider as unknown as { client: { chat: { completions: { create: () => Promise<unknown> } } } }).client = {
    chat: { completions: { create } },
  };
  return provider;
}

const req = {
  model: 'm',
  schema: z.object({ a: z.string() }),
  schemaName: 'Thing',
  messages: [{ role: 'user' as const, content: 'hi' }],
  maxRetries: 0,
};

describe('OpenRouterProvider typed errors', () => {
  it.each([
    ['APIConnectionTimeoutError', () => new OpenAI.APIConnectionTimeoutError()],
    ['APIUserAbortError', () => new OpenAI.APIUserAbortError()],
  ])('%s from the SDK -> LlmTimeoutError with the original on cause', async (_n, mk) => {
    const original = mk();
    const p = providerWith(async () => {
      throw original;
    });
    const err = await p.completeStructured(req).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(LlmTimeoutError);
    expect((err as LlmTimeoutError).cause).toBe(original);
  });

  it('other SDK errors pass through unchanged', async () => {
    const boom = new Error('upstream 503');
    const p = providerWith(async () => {
      throw boom;
    });
    await expect(p.completeStructured(req)).rejects.toBe(boom);
  });

  it('HTTP 200 with no choices -> StructuredOutputError carrying the provider message', async () => {
    const p = providerWith(async () => ({ error: { message: 'moderated' } }));
    const err = await p.completeStructured(req).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(StructuredOutputError);
    expect((err as Error).message).toContain('moderated');
  });

  it('output that never validates -> StructuredOutputError', async () => {
    const p = providerWith(async () => ({
      choices: [{ message: { content: '{"a": 1}' } }],
      usage: { prompt_tokens: 1, completion_tokens: 1 },
    }));
    await expect(p.completeStructured(req)).rejects.toBeInstanceOf(StructuredOutputError);
  });
});
