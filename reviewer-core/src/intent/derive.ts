import type { LLMProvider } from '@devdigest/shared';
import { IntentClassification } from '@devdigest/shared';
import type { IntentPrompt } from './prompt.js';

const MAX_SCOPE_ITEMS = 8;

export interface DeriveIntentInput {
  llm: LLMProvider;
  model: string;
  prompt: IntentPrompt;
  /** Ids of the sections actually sent; `sources_used` is intersected with them. */
  sentIds: string[];
  sessionId?: string;
  timeoutMs?: number;
}

export interface DeriveIntentResult {
  classification: IntentClassification;
  tokensIn: number;
  tokensOut: number;
  costUsd: number | null;
}

/** One structured LLM call that classifies the PR intent. */
export async function deriveIntent(input: DeriveIntentInput): Promise<DeriveIntentResult> {
  const res = await input.llm.completeStructured<IntentClassification>({
    model: input.model,
    schema: IntentClassification,
    schemaName: 'IntentClassification',
    messages: input.prompt.messages,
    ...(input.sessionId ? { sessionId: input.sessionId } : {}),
    ...(input.timeoutMs !== undefined ? { timeoutMs: input.timeoutMs } : {}),
  });
  const sent = new Set(input.sentIds);
  const d = res.data;
  return {
    classification: {
      ...d,
      in_scope: d.in_scope.slice(0, MAX_SCOPE_ITEMS),
      out_of_scope: d.out_of_scope.slice(0, MAX_SCOPE_ITEMS),
      sources_used: d.sources_used.filter((s) => sent.has(s)),
    },
    tokensIn: res.tokensIn,
    tokensOut: res.tokensOut,
    costUsd: res.costUsd,
  };
}
