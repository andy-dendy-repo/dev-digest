import { describe, it, expect } from "vitest";
import type { PrMeta } from "@devdigest/shared";
import { finding, review } from "../test-fixtures";
import { countFindings, diffTargetHref, prDetailHref, prIdForNumber } from "./helpers";

describe("prIdForNumber", () => {
  it("resolves the PR number to its row id, null until the list loads", () => {
    const pulls = [{ id: "uuid-482", number: 482 }] as PrMeta[];
    expect(prIdForNumber(pulls, 482)).toBe("uuid-482");
    expect(prIdForNumber(pulls, 1)).toBeNull();
    expect(prIdForNumber(undefined, 482)).toBeNull();
  });
});

describe("countFindings", () => {
  it("adds up findings of every run", () => {
    expect(
      countFindings([
        review({ id: "1", findings: [finding({ id: "a" })] }),
        review({ id: "2", findings: [finding({ id: "b" }), finding({ id: "c" })] }),
      ]),
    ).toBe(3);
  });
});

describe("prDetailHref", () => {
  it("sets a param and keeps the others", () => {
    expect(prDetailHref("r1", 482, new URLSearchParams("tab=findings"), "trace", "run-1")).toBe(
      "/repos/r1/pulls/482?tab=findings&trace=run-1",
    );
  });

  it("drops the query string when the last param is removed", () => {
    expect(prDetailHref("r1", 482, new URLSearchParams("trace=run-1"), "trace", null)).toBe(
      "/repos/r1/pulls/482",
    );
  });
});

describe("diffTargetHref", () => {
  const parse = (href: string) => {
    const [path, qs] = href.split("?");
    return { path, params: new URLSearchParams(qs ?? "") };
  };

  it("targets the Files changed tab at a file and line, keeping other params (SPEC-02 AC-79)", () => {
    const { path, params } = parse(diffTargetHref("r1", 482, new URLSearchParams("trace=run-1"), "src/a.ts", 12));
    expect(path).toBe("/repos/r1/pulls/482");
    expect(params.get("tab")).toBe("diff");
    expect(params.get("file")).toBe("src/a.ts");
    expect(params.get("line")).toBe("12");
    expect(params.get("trace")).toBe("run-1");
  });

  it("encodes a path with spaces and # so it round-trips, and a null line drops an earlier line", () => {
    const href = diffTargetHref("r1", 482, new URLSearchParams("tab=overview&line=5"), "src/my dir/a#b.ts", null);
    expect(href).not.toContain("#");
    expect(href).not.toContain(" ");
    const { params } = parse(href);
    expect(params.get("file")).toBe("src/my dir/a#b.ts");
    expect(params.get("tab")).toBe("diff");
    expect(params.has("line")).toBe(false);
  });
});
