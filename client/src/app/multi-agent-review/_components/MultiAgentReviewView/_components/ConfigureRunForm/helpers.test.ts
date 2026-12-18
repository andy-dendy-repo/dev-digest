import { describe, it, expect } from "vitest";
import type { AgentEstimate } from "@devdigest/shared";
import { combinedEstimate } from "./helpers";

const est = (agent_id: string, avg_duration_ms: number | null, avg_cost_usd: number | null): AgentEstimate => ({
  agent_id,
  runs: 1,
  avg_duration_ms,
  avg_cost_usd,
});

describe("combinedEstimate (AC-58)", () => {
  it("takes the longest time and the summed cost of the checked agents only", () => {
    const all = [est("a", 10_000, 0.1), est("b", 40_000, 0.25), est("c", 99_000, 9)];
    const r = combinedEstimate(["a", "b"], all);
    expect(r.ms).toBe(40_000);
    expect(r.cost).toBeCloseTo(0.35);
  });

  it("skips agents without a figure and returns null when none has it", () => {
    const all = [est("a", null, null), est("b", 5_000, null)];
    expect(combinedEstimate(["a", "b"], all)).toEqual({ ms: 5_000, cost: null });
    expect(combinedEstimate(["a"], all)).toEqual({ ms: null, cost: null });
    expect(combinedEstimate([], all)).toEqual({ ms: null, cost: null });
  });
});
