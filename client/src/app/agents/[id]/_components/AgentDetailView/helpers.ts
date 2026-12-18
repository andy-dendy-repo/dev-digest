/** Editor tabs (M2 adds Skills; M7 adds CI; later milestones add Evals/Stats). */
const VALID_TABS: readonly string[] = ["config", "skills", "context", "ci"];

/** The `?tab=` value if it names a known tab, else the Config tab. */
export function resolveTab(tab: string | null): string {
  return tab && VALID_TABS.includes(tab) ? tab : "config";
}
