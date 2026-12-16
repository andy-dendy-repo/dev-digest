import type { ChatMessage, LLMProvider, StructuredResult } from '@devdigest/shared';
import { PrBriefAnswer } from '@devdigest/shared';

export interface GenerateBriefInput {
  llm: LLMProvider;
  model: string;
  messages: ChatMessage[];
  timeoutMs?: number;
}

/**
 * One structured LLM call that writes the brief. The answer is returned as the provider
 * gave it: caps and path validation are the caller's job, after the call.
 */
export function generateBrief(input: GenerateBriefInput): Promise<StructuredResult<PrBriefAnswer>> {
  return input.llm.completeStructured<PrBriefAnswer>({
    model: input.model,
    schema: PrBriefAnswer,
    schemaName: 'PrBriefAnswer',
    messages: input.messages,
    ...(input.timeoutMs !== undefined ? { timeoutMs: input.timeoutMs } : {}),
  });
}
