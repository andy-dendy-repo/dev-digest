/**
 * The model's output could not be parsed/validated against the requested schema
 * (after any reprompts), or the provider returned no usable completion. Pure: no
 * provider detail beyond the message; the original error (if any) is on `cause`.
 */
export class StructuredOutputError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'StructuredOutputError';
  }
}

/** The LLM request timed out (provider SDK timeout or our own abort). The original error is on `cause`. */
export class LlmTimeoutError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'LlmTimeoutError';
  }
}
