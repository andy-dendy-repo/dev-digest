/**
 * SPEC-02 T2 [TDD] — generateBrief: exactly one structured call (AC-26).
 *
 * ASSUMED API (src/brief/generate.ts, exported from src/index.ts):
 *   generateBrief({ llm, model, messages, timeoutMs? }) -> Promise<StructuredResult<PrBriefAnswer>>
 *   One `llm.completeStructured` call: schemaName 'PrBriefAnswer', schema PrBriefAnswer, timeoutMs passed through.
 *   No post-processing (validation is the server's job, after the call).
 */
import { describe, it, expect } from 'vitest';
import type { LLMProvider, StructuredResult } from '@devdigest/shared';
import { PrBriefAnswer } from '@devdigest/shared';
import { generateBrief } from '../src/index.js';

type Req = Parameters<LLMProvider['completeStructured']>[0];

function stub(data: unknown) {
  const calls: Req[] = [];
  const llm: LLMProvider = {
    id: 'openai',
    async completeStructured<T>(req: Req): Promise<StructuredResult<T>> {
      calls.push(req);
      return { data: data as T, model: req.model, tokensIn: 120, tokensOut: 45, costUsd: 0.0007, raw: '{}', attempts: 2 };
    },
    async listModels() {
      return [];
    },
    async complete() {
      throw new Error('not used');
    },
    async embed() {
      return [];
    },
  };
  return { llm, calls };
}

describe('generateBrief', () => {
  it('makes exactly one structured call with schemaName PrBriefAnswer, passes timeoutMs, and returns the result untouched', async () => {
    const answer = {
      summary: 'x'.repeat(900), // over the 600 cap: not cut here
      risks: Array.from({ length: 12 }, (_, i) => ({ kind: 'k', title: `t${i}`, explanation: 'e', severity: 'low', file_refs: ['a.ts'] })),
      review_focus: [{ file: 'a.ts', line: 2.5, reason: 'r' }],
    };
    const { llm, calls } = stub(answer);
    const messages = [
      { role: 'system' as const, content: 'sys' },
      { role: 'user' as const, content: 'user' },
    ];

    const res = await generateBrief({ llm, model: 'gpt-4.1', messages, timeoutMs: 60_000 });

    expect(calls).toHaveLength(1);
    expect(calls[0]!.schemaName).toBe('PrBriefAnswer');
    expect(calls[0]!.schema).toBe(PrBriefAnswer);
    expect(calls[0]!.model).toBe('gpt-4.1');
    expect(calls[0]!.messages).toEqual(messages);
    expect(calls[0]!.timeoutMs).toBe(60_000);

    expect(res.data).toEqual(answer);
    expect([res.tokensIn, res.tokensOut, res.costUsd, res.attempts]).toEqual([120, 45, 0.0007, 2]);
  });

  it('propagates a provider failure (no swallowing, no second call)', async () => {
    const { llm, calls } = stub({});
    llm.completeStructured = async () => {
      calls.push({} as Req);
      throw new Error('upstream 503');
    };
    await expect(
      generateBrief({ llm, model: 'm', messages: [{ role: 'user', content: 'u' }], timeoutMs: 1000 }),
    ).rejects.toThrow('upstream 503');
    expect(calls).toHaveLength(1);
  });
});
