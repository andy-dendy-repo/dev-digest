import { describe, it, expect } from 'vitest';
import OpenAI from 'openai';
import Anthropic from '@anthropic-ai/sdk';
import { z } from 'zod';
import { LlmTimeoutError, StructuredOutputError } from '@devdigest/reviewer-core';
import { OpenAIProvider } from '../src/adapters/llm/openai.js';
import { AnthropicProvider } from '../src/adapters/llm/anthropic.js';

/** The SDK clients are private; swap the one method the adapter calls (no network, no keys). */
function openai(create: () => Promise<unknown>) {
  const p = new OpenAIProvider('k');
  (p as unknown as { client: unknown }).client = { chat: { completions: { create } } };
  return p;
}
function anthropic(create: () => Promise<unknown>) {
  const p = new AnthropicProvider('k');
  (p as unknown as { client: unknown }).client = { messages: { create } };
  return p;
}

const req = {
  model: 'm',
  schema: z.object({ a: z.string() }),
  schemaName: 'Thing',
  messages: [{ role: 'user' as const, content: 'hi' }],
  maxRetries: 0,
};

describe('OpenAIProvider typed errors', () => {
  it.each([
    ['APIConnectionTimeoutError', () => new OpenAI.APIConnectionTimeoutError()],
    ['APIUserAbortError', () => new OpenAI.APIUserAbortError()],
  ])('completeStructured: %s -> LlmTimeoutError (cause kept)', async (_n, mk) => {
    const original = mk();
    const err = await openai(async () => {
      throw original;
    })
      .completeStructured(req)
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(LlmTimeoutError);
    expect((err as LlmTimeoutError).cause).toBe(original);
  });

  it('complete: SDK timeout -> LlmTimeoutError', async () => {
    const p = openai(async () => {
      throw new OpenAI.APIConnectionTimeoutError();
    });
    await expect(p.complete({ model: 'm', messages: req.messages })).rejects.toBeInstanceOf(LlmTimeoutError);
  });

  it('output that never validates -> StructuredOutputError', async () => {
    const p = openai(async () => ({
      choices: [{ message: { content: '{"a": 1}' } }],
      usage: { prompt_tokens: 1, completion_tokens: 1 },
    }));
    await expect(p.completeStructured(req)).rejects.toBeInstanceOf(StructuredOutputError);
  });
});

describe('AnthropicProvider typed errors', () => {
  it.each([
    ['APIConnectionTimeoutError', () => new Anthropic.APIConnectionTimeoutError()],
    ['APIUserAbortError', () => new Anthropic.APIUserAbortError()],
  ])('completeStructured: %s -> LlmTimeoutError (cause kept)', async (_n, mk) => {
    const original = mk();
    const err = await anthropic(async () => {
      throw original;
    })
      .completeStructured(req)
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(LlmTimeoutError);
    expect((err as LlmTimeoutError).cause).toBe(original);
  });

  it('complete: SDK timeout -> LlmTimeoutError', async () => {
    const p = anthropic(async () => {
      throw new Anthropic.APIConnectionTimeoutError();
    });
    await expect(p.complete({ model: 'm', messages: req.messages })).rejects.toBeInstanceOf(LlmTimeoutError);
  });

  it('output that never validates -> StructuredOutputError', async () => {
    const p = anthropic(async () => ({
      content: [{ type: 'tool_use', id: 't', name: 'Thing', input: { a: 1 } }],
      usage: { input_tokens: 1, output_tokens: 1 },
    }));
    await expect(p.completeStructured(req)).rejects.toBeInstanceOf(StructuredOutputError);
  });
});
