import { describe, it, expect } from "vitest";
import { blastFixture } from "./test-fixtures";
import { blastCounts, callerHref, declaringFiles, historyReasonKey, linkSha, symbolsWithoutCallers } from "./helpers";

describe("blastCounts", () => {
  it("counts symbols and callers, and dedupes endpoints and crons across groups", () => {
    expect(blastCounts(blastFixture())).toEqual({ symbols: 3, callers: 3, endpoints: 2, crons: 1 });
  });
});

describe("symbolsWithoutCallers / declaringFiles", () => {
  it("lists changed symbols that have no downstream group", () => {
    expect(symbolsWithoutCallers(blastFixture()).map((x) => x.name)).toEqual(["unused"]);
  });

  it("returns the files declaring a symbol name", () => {
    expect(declaringFiles(blastFixture(), "rateLimit")).toEqual(["src/rate.ts"]);
    expect(declaringFiles(blastFixture(), "nope")).toEqual([]);
  });
});

describe("linkSha / callerHref", () => {
  const caller = { name: "publicList", file: "src/api/public/index.ts", line: 23 };

  it("pins to the indexed sha, falling back to the head sha", () => {
    expect(linkSha(blastFixture(), "head222")).toBe("idx111");
    expect(linkSha(blastFixture({ indexed_sha: null }), "head222")).toBe("head222");
    expect(linkSha(blastFixture({ indexed_sha: null }), null)).toBeNull();
  });

  it("builds a GitHub blob link, or null with no repo or sha", () => {
    expect(callerHref("acme/api", "idx111", caller)).toBe(
      "https://github.com/acme/api/blob/idx111/src/api/public/index.ts#L23",
    );
    expect(callerHref(null, "idx111", caller)).toBeNull();
    expect(callerHref("acme/api", null, caller)).toBeNull();
  });
});

describe("historyReasonKey", () => {
  it("maps known reasons and falls back for unknown or inherited keys", () => {
    expect(historyReasonKey("github_error")).toBe("history.unavailable.github_error");
    expect(historyReasonKey("toString")).toBe("history.unavailable.other");
    expect(historyReasonKey("whatever")).toBe("history.unavailable.other");
  });
});
