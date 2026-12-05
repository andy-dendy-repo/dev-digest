import type { DegradedReason } from "@devdigest/shared";

/** Message key (under `blast.degraded.reason`) for each way the blast map can be incomplete. */
export const DEGRADED_REASON_KEY = {
  flag_off: "degraded.reason.flag_off",
  index_failed: "degraded.reason.index_failed",
  index_partial: "degraded.reason.index_partial",
  repo_too_large: "degraded.reason.repo_too_large",
  no_data: "degraded.reason.no_data",
} as const satisfies Record<DegradedReason, string>;

/** Message key for the prior-PRs `unavailable_reason`; anything unknown maps to `other`. */
export const HISTORY_REASON_KEY = {
  github_unavailable: "history.unavailable.github_unavailable",
  github_error: "history.unavailable.github_error",
} as const satisfies Record<string, string>;

export const HISTORY_REASON_FALLBACK_KEY = "history.unavailable.other";
