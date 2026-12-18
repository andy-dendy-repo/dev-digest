import type { CiInstallation } from "@devdigest/shared";

/**
 * The moment an installation row's relative time counts from: its latest run, or
 * the installation itself when nothing has run yet (AC-3).
 */
export function installationStamp(inst: CiInstallation): string {
  return inst.last_run?.ran_at ?? inst.installed_at;
}

/** The newest `limit` runs of an agent, newest first (the API already sorts; this guards the cap). */
export function recentRuns<T extends { ran_at: string | null }>(runs: readonly T[], limit = 10): T[] {
  return [...runs]
    .sort((a, b) => (Date.parse(b.ran_at ?? "") || 0) - (Date.parse(a.ran_at ?? "") || 0))
    .slice(0, limit);
}
