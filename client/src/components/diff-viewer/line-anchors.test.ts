import { describe, it, expect } from "vitest";
import { parsePatch } from "./helpers";
import { keysForLine, lineKey, partitionByKey, renderedKeysFor } from "./line-anchors";

const lines = parsePatch("@@ -4,2 +4,2 @@\n same\n-old\n+new");
const [hunk, ctx, del, add] = lines;

describe("line anchors", () => {
  it("lets context lines host items on both sides, add/del on one", () => {
    expect(keysForLine(ctx!)).toEqual(["RIGHT:4", "LEFT:4"]);
    expect(keysForLine(del!)).toEqual(["LEFT:5"]);
    expect(keysForLine(add!)).toEqual(["RIGHT:5"]);
    expect(keysForLine(hunk!)).toEqual([]);
    expect(lineKey("RIGHT", null)).toBeNull();
  });

  it("collects every key a patch's lines can host", () => {
    expect([...renderedKeysFor(lines)].sort()).toEqual(["LEFT:4", "LEFT:5", "RIGHT:4", "RIGHT:5"]);
    expect(renderedKeysFor([]).size).toBe(0);
  });
});

describe("partitionByKey", () => {
  it("groups items by key onto rendered lines and returns the rest as unmatched", () => {
    const items = [
      { id: "a", line: 5 },
      { id: "b", line: 5 },
      { id: "c", line: 99 },
    ];
    const { matched, unmatched } = partitionByKey(items, (i) => `RIGHT:${i.line}`, new Set(["RIGHT:5"]));
    expect(matched.get("RIGHT:5")!.map((i) => i.id)).toEqual(["a", "b"]);
    expect(unmatched.map((i) => i.id)).toEqual(["c"]);
  });
});
