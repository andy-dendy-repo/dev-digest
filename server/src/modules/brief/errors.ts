import type { BriefFailureReason } from '@devdigest/shared';
import { AppError } from '../../platform/errors.js';

const STATUS: Record<BriefFailureReason, number> = {
  no_provider_key: 409,
  input_too_large: 422,
  timeout: 504,
  provider_error: 502,
  invalid_output: 502,
  internal: 500,
};

/** Fixed texts: the client shows its own message per reason; nothing from the PR or the provider. */
const MESSAGE: Record<BriefFailureReason, string> = {
  no_provider_key: 'No API key is configured for the Risk Brief model.',
  input_too_large: 'The pull request is too large to brief.',
  timeout: 'The model did not answer in time.',
  provider_error: 'The model provider returned an error.',
  invalid_output: 'The model returned an answer that could not be used.',
  internal: 'Generating the brief failed.',
};

/** A brief generation that failed with one reason code; the body is `details: { reason }`. */
export class BriefGenerationError extends AppError {
  constructor(public readonly reason: BriefFailureReason) {
    super('brief_generation_failed', MESSAGE[reason], STATUS[reason], { reason });
    this.name = 'BriefGenerationError';
  }
}
