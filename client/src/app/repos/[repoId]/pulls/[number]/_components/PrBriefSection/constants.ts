import type { BriefFailureReason } from "@devdigest/shared";

/** The `error.details.reason` values the server sends; anything else is shown as `internal`. */
export const FAILURE_REASONS = [
  "no_provider_key",
  "timeout",
  "provider_error",
  "invalid_output",
  "input_too_large",
  "internal",
] as const satisfies readonly BriefFailureReason[];
