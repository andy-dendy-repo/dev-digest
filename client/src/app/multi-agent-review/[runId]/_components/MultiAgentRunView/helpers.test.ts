import { describe, it, expect } from "vitest";
import { column, finding } from "@/test/multi-agent-fixtures";
import { configureHref, liveLogRunIds, parseView, sortFindings } from "./helpers";

describe("sortFindings (AC-74)", () => {
  it("orders by severity, then file, then line, without mutating the input", () => {
    const input = [
      finding({ id: "w-b", severity: "WARNING", file: "b.ts", start_line: 1 }),
      finding({ id: "s", severity: "SUGGESTION", file: "a.ts", start_line: 1 }),
      finding({ id: "w-a-9", severity: "WARNING", file: "a.ts", start_line: 9 }),
      finding({ id: "c", severity: "CRITICAL", file: "z.ts", start_line: 50 }),
      finding({ id: "w-a-2", severity: "WARNING", file: "a.ts", start_line: 2 }),
    ];
    const ids = sortFindings(input).map((f) => f.id);
    expect(ids).toEqual(["c", "w-a-2", "w-a-9", "w-b", "s"]);
    expect(input[0]!.id).toBe("w-b");
  });
});

describe("liveLogRunIds (AC-79)", () => {
  it("caps at the limit, keeps display order and only counts running columns", () => {
    const cols = [
      column({ run_id: "r1", status: "running" }),
      column({ run_id: "r2", status: "done" }),
      column({ run_id: "r3", status: "running" }),
      column({ run_id: "r4", status: "failed" }),
      column({ run_id: "r5", status: "running" }),
      column({ run_id: "r6", status: "running" }),
      column({ run_id: "r7", status: "running" }),
    ];
    expect(liveLogRunIds(cols, 4)).toEqual(["r1", "r3", "r5", "r6"]);
    expect(liveLogRunIds(cols, 2)).toEqual(["r1", "r3"]);
    expect(liveLogRunIds([column({ run_id: "x" })], 4)).toEqual([]);
  });
});

describe("parseView", () => {
  it("is Columns unless the value is exactly tabs", () => {
    expect(parseView("tabs")).toBe("tabs");
    expect(parseView("columns")).toBe("columns");
    expect(parseView(null)).toBe("columns");
    expect(parseView("bogus")).toBe("columns");
  });
});

describe("configureHref (AC-67, AC-68)", () => {
  it("pre-fills the PR and the known agents of the run", () => {
    const href = configureHref({
      pr_id: "p1",
      columns: [column({ run_id: "r1", agent_id: "a1" }), column({ run_id: "r2", agent_id: null }), column({ run_id: "r3", agent_id: "a3" })],
    });
    const url = new URL(href, "http://x");
    expect(url.pathname).toBe("/multi-agent-review");
    expect(url.searchParams.get("configure")).toBe("1");
    expect(url.searchParams.get("pr")).toBe("p1");
    expect(url.searchParams.get("agents")).toBe("a1,a3");
  });
});
