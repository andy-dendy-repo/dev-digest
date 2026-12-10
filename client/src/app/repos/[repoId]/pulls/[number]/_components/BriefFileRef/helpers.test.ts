import { describe, it, expect } from "vitest";
import { parseBriefRef } from "./helpers";

describe("parseBriefRef", () => {
  it("splits a stored ref into path and start line; no line → null (SPEC-02 AC-81)", () => {
    expect(parseBriefRef("a.ts")).toEqual({ path: "a.ts", line: null });
    expect(parseBriefRef("src/a.ts:5")).toEqual({ path: "src/a.ts", line: 5 });
    expect(parseBriefRef("src/a.ts:5-9")).toEqual({ path: "src/a.ts", line: 5 });
  });
});
