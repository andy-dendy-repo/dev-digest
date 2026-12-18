import type { IconName } from "@devdigest/ui";
import type { CiFailOn } from "@devdigest/shared";

/** Editor tab descriptor. `labelKey` resolves under the `agents` namespace. */
export interface EditorTab {
  key: string;
  labelKey: string;
  icon: IconName;
}

/** Editor tabs. M2 adds Skills; later milestones add the rest. */
export const TABS: readonly EditorTab[] = [
  { key: "config", labelKey: "editor.tabs.config", icon: "Settings" },
  { key: "skills", labelKey: "editor.tabs.skills", icon: "Sparkles" },
  { key: "context", labelKey: "editor.tabs.context", icon: "FileText" },
  { key: "ci", labelKey: "editor.tabs.ci", icon: "Workflow" },
];

/** CI gate policy options — when a CI review blocks/fails (labels i18n'd under agents › config). */
export const CI_FAIL_ON_VALUES: readonly CiFailOn[] = ["never", "critical", "warning", "any"];
