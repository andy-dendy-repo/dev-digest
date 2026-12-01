import { describe, it, expect } from "vitest";
import type { FindingRecord } from "@devdigest/shared";
import { findingKey, mostSevere, partitionFindings } from "./findings";

function finding(o: Partial<FindingRecord> & { id: string }): FindingRecord {
  return {
    severity: "WARNING",
    category: "bug",
    title: o.id,
    file: "src/a.ts",
    start_line: 1,
    end_line: 1,
    rationale: "r",
    confidence: 0.9,
    kind: "finding",
    trifecta_components: null,
    evidence: null,
    review_id: "r1",
    accepted_at: null,
    dismissed_at: null,
    ...o,
  };
}

describe("findingKey", () => {
  it("anchors a finding on the new side of its start line", () => {
    expect(findingKey({ start_line: 7 })).toBe("RIGHT:7");
  });
});

describe("mostSevere", () => {
  it("picks the most severe among several, regardless of order", () => {
    const sugg = finding({ id: "s", severity: "SUGGESTION" });
    const warn = finding({ id: "w", severity: "WARNING" });
    const crit = finding({ id: "c", severity: "CRITICAL" });
    expect(mostSevere([sugg, crit, warn])).toBe("CRITICAL");
    expect(mostSevere([sugg, warn])).toBe("WARNING");
    expect(mostSevere([sugg])).toBe("SUGGESTION");
  });

  it("falls back to INFO for an empty list", () => {
    expect(mostSevere([])).toBe("INFO");
  });
});

describe("partitionFindings", () => {
  it("puts findings on rendered new-side lines under their key and the rest outside the patch", () => {
    const a = finding({ id: "a", start_line: 2 });
    const b = finding({ id: "b", start_line: 2 });
    const c = finding({ id: "c", start_line: 90 });
    const { matched, outside } = partitionFindings([a, b, c], new Set(["RIGHT:2", "LEFT:2"]));
    expect(matched.get("RIGHT:2")).toEqual([a, b]);
    expect(outside).toEqual([c]);
  });
});
