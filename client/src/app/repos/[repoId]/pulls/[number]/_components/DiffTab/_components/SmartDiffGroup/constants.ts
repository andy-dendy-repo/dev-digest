import type { SmartDiffRole } from "@devdigest/shared";

/** Per-role presentation. Labels/descriptions are `prReview.smartDiff.*` message keys; colours are CSS vars. */
export const ROLE_META = {
  core: { labelKey: "coreLabel", descriptionKey: "coreDescription", color: "var(--accent)" },
  tests: { labelKey: "testsLabel", descriptionKey: "testsDescription", color: "var(--ok)" },
  wiring: { labelKey: "wiringLabel", descriptionKey: "wiringDescription", color: "var(--violet)" },
  docs: { labelKey: "docsLabel", descriptionKey: "docsDescription", color: "var(--info)" },
  boilerplate: {
    labelKey: "boilerplateLabel",
    descriptionKey: "boilerplateDescription",
    color: "var(--text-muted)",
  },
} as const satisfies Record<SmartDiffRole, { labelKey: string; descriptionKey: string; color: string }>;

/** Low-signal groups start folded so the reviewer lands on the code that matters. */
export const COLLAPSED_BY_DEFAULT: ReadonlySet<SmartDiffRole> = new Set<SmartDiffRole>(["docs", "boilerplate"]);
