import { describe, it, expect } from "vitest";
import { NAV, resolveHref } from "./nav";

describe("NAV (AC-96)", () => {
  it("has a GLOBAL section with a CI Runs item that opens /ci-runs", () => {
    const global = NAV.find((g) => g.section === "GLOBAL");
    expect(global).toBeDefined();
    const item = global!.items.find((i) => i.label === "CI Runs");
    expect(item).toBeDefined();
    expect(resolveHref(item!.href, "repo-1")).toBe("/ci-runs");
  });

  it("keeps the existing sections intact", () => {
    expect(NAV.map((g) => g.section)).toEqual(expect.arrayContaining(["WORKSPACE", "SKILLS LAB"]));
    const keys = NAV.flatMap((g) => g.items.map((i) => i.key));
    expect(keys).toEqual(expect.arrayContaining(["pulls", "context", "skills", "agents", "conventions"]));
  });
});
