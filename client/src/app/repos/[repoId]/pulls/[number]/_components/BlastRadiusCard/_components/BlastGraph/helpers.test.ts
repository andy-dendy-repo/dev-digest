import { describe, it, expect } from "vitest";
import type { BlastDownstream } from "@devdigest/shared";
import { fitLabel, layoutGraph } from "./helpers";

const group = (symbol: string, callers: [string, string, number][], endpoints: string[] = [], crons: string[] = []): BlastDownstream => ({
  symbol,
  rank: 0,
  truncated: false,
  callers: callers.map(([name, file, line]) => ({ name, file, line })),
  endpoints_affected: endpoints,
  crons_affected: crons,
});

const CAPS = { maxSymbols: 8, maxCallers: 6 };

describe("layoutGraph", () => {
  const downstream = [
    group("a", [["f", "x.ts", 1], ["g", "y.ts", 2]], ["GET /one"], ["job (daily)"]),
    group("b", [["f", "x.ts", 5]], ["GET /one"]),
  ];

  it("has one node per unique caller, shared endpoints once, and dashed symbol-to-endpoint edges", () => {
    const g = layoutGraph(downstream, CAPS);
    expect(g.nodes.filter((n) => n.kind === "symbol")).toHaveLength(2);
    expect(g.nodes.filter((n) => n.kind === "caller")).toHaveLength(2);
    expect(g.nodes.filter((n) => n.kind === "endpoint")).toHaveLength(1);
    expect(g.nodes.filter((n) => n.kind === "cron")).toHaveLength(1);
    expect(g.edges.filter((e) => e.dashed)).toHaveLength(3);
    expect(g.edges.filter((e) => !e.dashed)).toHaveLength(3);
    const col = (k: string) => new Set(g.nodes.filter((n) => n.kind === k).map((n) => n.x));
    expect(col("endpoint")).toEqual(col("cron"));
    expect([...col("symbol")][0]).toBeLessThan([...col("caller")][0]!);
    expect([...col("caller")][0]).toBeLessThan([...col("endpoint")][0]!);
  });

  it("adds overflow nodes past the symbol and caller caps", () => {
    const many = Array.from({ length: 10 }, (_, i) => group(`s${i}`, [[`c${i}`, "f.ts", i]]));
    const capped = layoutGraph(many, CAPS);
    expect(capped.nodes.filter((n) => n.kind === "symbol")).toHaveLength(8);
    expect(capped.nodes.find((n) => n.kind === "more" && n.count === 2)).toBeDefined();

    const wide = layoutGraph([group("s", Array.from({ length: 9 }, (_, i) => [`c${i}`, "f.ts", i] as [string, string, number]))], CAPS);
    expect(wide.nodes.filter((n) => n.kind === "caller")).toHaveLength(6);
    expect(wide.nodes.find((n) => n.kind === "more" && n.count === 3)).toBeDefined();
  });

  it("is deterministic and keeps every edge endpoint on a node", () => {
    const a = layoutGraph(downstream, CAPS);
    expect(layoutGraph(downstream, CAPS)).toEqual(a);
    const ids = new Set(a.nodes.map((n) => n.id));
    for (const e of a.edges) {
      expect(ids.has(e.from)).toBe(true);
      expect(ids.has(e.to)).toBe(true);
    }
    expect(a.width).toBeGreaterThan(0);
    expect(a.height).toBeGreaterThan(0);
  });
});

describe("fitLabel", () => {
  it("keeps short labels and ellipsizes long ones", () => {
    expect(fitLabel("short")).toBe("short");
    expect(fitLabel("x".repeat(40))).toHaveLength(26);
    expect(fitLabel("x".repeat(40)).endsWith("…")).toBe(true);
  });
});
