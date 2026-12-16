import type { IconName } from "@devdigest/ui";
import type { RiskSeverity } from "@devdigest/shared";

/** Severity → colour token and fallback icon (high = critical, medium = warning, low = info). */
export const SEVERITY_META: Record<RiskSeverity, { color: string; icon: IconName }> = {
  high: { color: "var(--crit)", icon: "AlertOctagon" },
  medium: { color: "var(--warn)", icon: "AlertTriangle" },
  low: { color: "var(--info)", icon: "Info" },
};

/** Icon by risk `kind` (free text from the model); unknown kinds use the severity icon. */
export const KIND_ICON: Record<string, IconName> = {
  security: "Shield",
  perf: "Zap",
  performance: "Zap",
  dependency: "Boxes",
  bug: "Bug",
  test: "FlaskConical",
};
