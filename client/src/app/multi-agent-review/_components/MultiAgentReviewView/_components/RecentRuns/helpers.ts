import type { MultiAgentRunSummary } from "@devdigest/shared";

/** Which status label a recent-run row shows. */
export function statusKey(run: Pick<MultiAgentRunSummary, "status" | "failed_count">): "running" | "done" | "doneFailed" {
  if (run.status === "running") return "running";
  return run.failed_count > 0 ? "doneFailed" : "done";
}
