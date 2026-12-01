import { describe, it, expect } from "vitest";
import type { PrIntentResponse } from "@devdigest/shared";
import { intentViewState, isTitleOnly, sourceHref } from "./helpers";
import { intentRecord } from "../test-fixtures";

describe("intentViewState", () => {
  it("maps every response status to a view", () => {
    const record = intentRecord();
    const cases: [PrIntentResponse | undefined, unknown][] = [
      [undefined, { state: "loading" }],
      [{ status: "none", intent: null }, { state: "none" }],
      [{ status: "deriving", intent: null }, { state: "deriving" }],
      [{ status: "ready", intent: record }, { state: "ready", record }],
      [{ status: "stale", intent: record }, { state: "stale", record }],
      [{ status: "failed", intent: null, reason: "timeout" }, { state: "failed", reason: "timeout" }],
    ];
    for (const [response, view] of cases) expect(intentViewState(response)).toEqual(view);
  });
});

describe("sourceHref", () => {
  it("links repo docs to the blob at the head sha and others to their own URL", () => {
    expect(sourceHref({ kind: "repo_doc", ref: "specs/a b.md" }, "acme/api", "abc123")).toBe(
      "https://github.com/acme/api/blob/abc123/specs/a%20b.md",
    );
    expect(sourceHref({ kind: "changed_doc", ref: "docs/x.md" }, "acme/api", "abc123")).toContain("/blob/abc123/docs/x.md");
    expect(sourceHref({ kind: "repo_doc", ref: "specs/a.md" }, null, "abc123")).toBeNull();
    expect(sourceHref({ kind: "issue", ref: "https://github.com/acme/api/issues/7" }, "acme/api", "abc123")).toBe(
      "https://github.com/acme/api/issues/7",
    );
    expect(sourceHref({ kind: "gist", ref: "https://gist.github.com/u/1" }, null, null)).toBe("https://gist.github.com/u/1");
    expect(sourceHref({ kind: "web_doc", ref: "https://wiki.example.com/p" }, null, null)).toBe("https://wiki.example.com/p");
    expect(sourceHref({ kind: "title", ref: "title" }, "acme/api", "abc123")).toBeNull();
  });
});

describe("isTitleOnly", () => {
  it("is true only with no description and no readable ticket or plan", () => {
    const unreadable = intentRecord({ sources: [{ id: "doc-1", kind: "web_doc", ref: "https://x.io", status: "unavailable", chars: 0 }] });
    expect(isTitleOnly("", unreadable)).toBe(true);
    expect(isTitleOnly(null, intentRecord({ sources: [] }))).toBe(true);
    expect(isTitleOnly("  \n", unreadable)).toBe(true);
    expect(isTitleOnly("Adds a limiter", unreadable)).toBe(false);
    expect(isTitleOnly("", intentRecord())).toBe(false);
  });
});
