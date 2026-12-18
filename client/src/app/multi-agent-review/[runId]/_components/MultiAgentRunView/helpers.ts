import type { AgentColumn, FindingRecord, MultiAgentRun } from "@devdigest/shared";
import { severityRank } from "@/lib/findings-severity";
import { VIEWS, type RunView } from "./constants";

/** Most severe first, then file, then line. Returns a new array. */
export function sortFindings(findings: readonly FindingRecord[]): FindingRecord[] {
  return [...findings].sort(
    (a, b) =>
      severityRank(a.severity) - severityRank(b.severity) ||
      a.file.localeCompare(b.file) ||
      a.start_line - b.start_line,
  );
}

/** Run ids that get a live log: the first `limit` running columns, in display order. */
export function liveLogRunIds(columns: readonly AgentColumn[], limit: number): string[] {
  return columns
    .filter((c) => c.status === "running")
    .slice(0, limit)
    .map((c) => c.run_id);
}

/** The `?view` value, Columns when missing or unknown. */
export function parseView(value: string | null): RunView {
  return VIEWS.find((v) => v === value) ?? "columns";
}

/** Configure-run link pre-filled with this run's pull request and agents. */
export function configureHref(run: Pick<MultiAgentRun, "pr_id" | "columns">): string {
  const agents = run.columns.flatMap((c) => (c.agent_id ? [c.agent_id] : []));
  const params = new URLSearchParams({ configure: "1", pr: run.pr_id });
  if (agents.length > 0) params.set("agents", agents.join(","));
  return `/multi-agent-review?${params.toString()}`;
}
