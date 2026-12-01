import type { IntentConfidence } from "@devdigest/shared";

/** Confidence level → badge colours, shared by the intent card and the intent strip. */
export const CONFIDENCE_COLOR: Record<IntentConfidence, { color: string; bg: string }> = {
  high: { color: "var(--ok)", bg: "var(--ok-bg)" },
  medium: { color: "var(--warn)", bg: "var(--warn-bg)" },
  low: { color: "var(--crit)", bg: "var(--crit-bg)" },
};
