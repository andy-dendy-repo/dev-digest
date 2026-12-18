/** Pure helpers for the agent picker. */

/** What the primary button does for a given number of checked agents. */
export type RunMode = "none" | "single" | "multi";

export function runMode(checkedCount: number): RunMode {
  if (checkedCount <= 0) return "none";
  return checkedCount === 1 ? "single" : "multi";
}

/** Ids of the enabled agents (the pre-checked set when the panel opens). */
export function enabledIds(agents: readonly { id: string; enabled: boolean }[]): string[] {
  return agents.filter((a) => a.enabled).map((a) => a.id);
}
