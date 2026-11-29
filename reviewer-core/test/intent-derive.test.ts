/**
 * M3 Step 8 [TDD] — deriveIntent (spec §3).
 *
 * ASSUMED API (src/intent/derive.ts, exported from src/index.ts):
 *   deriveIntent({ llm, model, prompt: { messages, sections }, sentIds: string[],
 *                  sessionId?, timeoutMs? })
 *     -> Promise<{ classification: IntentClassification; tokensIn: number; tokensOut: number; costUsd: number | null }>
 *   One `llm.completeStructured` call with schemaName 'IntentClassification'.
 *   `sources_used` is intersected with `sentIds`; `in_scope` / `out_of_scope` are sliced to 8.
 */
import { describe, it, expect } from 'vitest';
import type { LLMProvider, StructuredResult } from '@devdigest/shared';
import { IntentClassification } from '@devdigest/shared';
import { deriveIntent } from '../src/index.js';

type Req = Parameters<LLMProvider['completeStructured']>[0];

function stub(data: unknown, usage = { tokensIn: 120, tokensOut: 45, costUsd: 0.0007 as number | null }) {
  const calls: Req[] = [];
  const llm: LLMProvider = {
    id: 'openrouter',
    async completeStructured<T>(req: Req): Promise<StructuredResult<T>> {
      calls.push(req);
      return { data: data as T, model: req.model, ...usage, raw: '', attempts: 1 };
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

const prompt = {
  messages: [
    { role: 'system' as const, content: 'sys' },
    { role: 'user' as const, content: 'user' },
  ],
  sections: [
    { id: 'title', text: 't' },
    { id: 'issue-1', text: 'i' },
  ],
};

const eleven = Array.from({ length: 11 }, (_, i) => `item ${i}`);

describe('deriveIntent', () => {
  it('makes exactly one structured call, drops unknown source ids, caps lists at 8, returns usage', async () => {
    const { llm, calls } = stub({
      intent: 'Add rate limiting',
      in_scope: eleven,
      out_of_scope: eleven,
      sources_used: ['title', 'issue-1', 'issue-99', 'made-up'],
      notes: 'plan wins',
      confidence: 'medium',
    });

    const res = await deriveIntent({
      llm,
      model: 'cheap/model',
      prompt,
      sentIds: ['title', 'issue-1', 'description'],
      sessionId: 'sess-1',
      timeoutMs: 60_000,
    });

    expect(calls).toHaveLength(1);
    expect(calls[0]!.schemaName).toBe('IntentClassification');
    expect(calls[0]!.schema).toBe(IntentClassification);
    expect(calls[0]!.model).toBe('cheap/model');
    expect(calls[0]!.messages).toEqual(prompt.messages);
    expect(calls[0]!.sessionId).toBe('sess-1');

    expect(res.classification.sources_used).toEqual(['title', 'issue-1']);
    expect(res.classification.in_scope).toEqual(eleven.slice(0, 8));
    expect(res.classification.out_of_scope).toEqual(eleven.slice(0, 8));
    expect(res.classification.intent).toBe('Add rate limiting');
    expect(res.classification.notes).toBe('plan wins');
    expect(res.classification.confidence).toBe('medium');
    expect(res.tokensIn).toBe(120);
    expect(res.tokensOut).toBe(45);
    expect(res.costUsd).toBe(0.0007);
  });

  it('forwards timeoutMs to completeStructured when given', async () => {
    const { llm, calls } = stub({ intent: 'x', in_scope: [], out_of_scope: [], sources_used: [] });
    await deriveIntent({ llm, model: 'm', prompt, sentIds: ['title'], timeoutMs: 12_345 });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.timeoutMs).toBe(12_345);
  });

  it('keeps short lists untouched and passes a null cost through', async () => {
    const { llm } = stub(
      { intent: 'x', in_scope: ['a'], out_of_scope: [], sources_used: ['title'] },
      { tokensIn: 1, tokensOut: 2, costUsd: null },
    );
    const res = await deriveIntent({ llm, model: 'm', prompt, sentIds: ['title'] });
    expect(res.classification.in_scope).toEqual(['a']);
    expect(res.classification.out_of_scope).toEqual([]);
    expect(res.costUsd).toBeNull();
  });
});
