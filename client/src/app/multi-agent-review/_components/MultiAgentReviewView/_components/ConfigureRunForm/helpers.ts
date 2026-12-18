import type { AgentEstimate } from "@devdigest/shared";
import { AGENT_PALETTE } from "./constants";

/** Parallel estimate of the checked agents: the longest time and the summed cost,
    each over the agents that have that figure (null when none does). */
export function combinedEstimate(
  checkedIds: readonly string[],
  estimates: readonly AgentEstimate[],
): { ms: number | null; cost: number | null } {
  const rows = estimates.filter((e) => checkedIds.includes(e.agent_id));
  const times = rows.flatMap((e) => (e.avg_duration_ms == null ? [] : [e.avg_duration_ms]));
  const costs = rows.flatMap((e) => (e.avg_cost_usd == null ? [] : [e.avg_cost_usd]));
  return {
    ms: times.length > 0 ? Math.max(...times) : null,
    cost: costs.length > 0 ? costs.reduce((a, b) => a + b, 0) : null,
  };
}

/** Palette colour of the agent card at `index`. */
export function paletteColor(index: number): string {
  return AGENT_PALETTE[index % AGENT_PALETTE.length]!;
}
