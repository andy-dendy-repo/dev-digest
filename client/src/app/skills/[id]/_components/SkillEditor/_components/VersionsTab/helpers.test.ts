import { describe, it, expect } from "vitest";
import { bodyDiff, versionDiffs } from "./helpers";

describe("bodyDiff", () => {
  it("is empty for equal texts", () => {
    expect(bodyDiff("a\nb", "a\nb")).toEqual({ patch: "", additions: 0, deletions: 0 });
  });

  it("marks every line of a first version as added", () => {
    expect(bodyDiff("", "# Rule\nUse async.")).toEqual({
      patch: "@@ -1,0 +1,2 @@\n+# Rule\n+Use async.",
      additions: 2,
      deletions: 0,
    });
  });

  it("keeps 3 lines of context around a changed line, with line numbers", () => {
    const before = ["1", "2", "3", "4", "5", "6", "7", "8", "9"].join("\n");
    const after = ["1", "2", "3", "4", "five", "6", "7", "8", "9"].join("\n");
    expect(bodyDiff(before, after)).toEqual({
      patch: "@@ -2,7 +2,7 @@\n 2\n 3\n 4\n-5\n+five\n 6\n 7\n 8",
      additions: 1,
      deletions: 1,
    });
  });

  it("splits distant changes into separate hunks and counts inserted lines", () => {
    const lines = Array.from({ length: 20 }, (_, i) => `L${i + 1}`);
    const after = [...lines];
    after[0] = "first";
    after.splice(15, 0, "inserted");
    const { patch, additions, deletions } = bodyDiff(lines.join("\n"), after.join("\n"));
    expect(patch.split("\n").filter((l) => l.startsWith("@@"))).toEqual(["@@ -1,4 +1,4 @@", "@@ -13,6 +13,7 @@"]);
    expect([additions, deletions]).toEqual([2, 1]);
  });
});

describe("versionDiffs", () => {
  it("diffs each version against the next older one; the oldest against nothing", () => {
    const at = "2026-11-28T10:00:00Z";
    const diffs = versionDiffs([
      { version: 3, body: "a\nb\nc", created_at: at, token_count: 3 },
      { version: 2, body: "a\nb", created_at: at, token_count: 2 },
      { version: 1, body: "a", created_at: at, token_count: 1 },
    ]);
    expect([...diffs].map(([v, d]) => [v, d.additions, d.deletions])).toEqual([
      [3, 1, 0],
      [2, 1, 0],
      [1, 1, 0],
    ]);
  });
});
