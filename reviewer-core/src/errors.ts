/**
 * The model's output could not be parsed/validated against the requested schema
 * (after any reprompts), or the provider returned no usable completion. Pure: no
 * provider detail beyond the message; the original error (if any) is on `cause`.
 * `raw` is the model's last raw output (for server logs only; never send it to a client).
 */
export class StructuredOutputError extends Error {
  declare readonly raw?: string;

  constructor(message: string, options?: { cause?: unknown; raw?: string }) {
    super(message, options?.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = 'StructuredOutputError';
    if (options?.raw !== undefined) {
      // Non-enumerable: keeps the raw output out of JSON/pino serialisation by accident.
      Object.defineProperty(this, 'raw', { value: options.raw, enumerable: false });
    }
  }
}

/** The LLM request timed out (provider SDK timeout or our own abort). The original error is on `cause`. */
export class LlmTimeoutError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'LlmTimeoutError';
  }
}
