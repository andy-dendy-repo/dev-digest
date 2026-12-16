import { describe, it, expect } from "vitest";
import type { ProjectContextDocument } from "@devdigest/shared";
import { attachedTokens, buildContextRows, filterRows, serializeAs } from "./project-context";

function doc(
  path: string,
  type: ProjectContextDocument["type"],
  tokens: number | null,
): ProjectContextDocument {
  return { path, type, tokens, size_bytes: 100, used_by_agents: 0 };
}

// Already in the AC-65 order the server returns: specs, docs, insights, then path.
const DOCUMENTS = [
  doc("specs/a.md", "specs", 10),
  doc("specs/b.md", "specs", 20),
  doc("docs/c.md", "docs", 30),
  doc("insights/d.md", "insights", null),
];

describe("project-context helpers", () => {
  it("lists attached rows first in saved order, then unattached rows in listing order (AC-24)", () => {
    const rows = buildContextRows(DOCUMENTS, ["docs/c.md", "specs/b.md"], false);

    expect(rows.map((r) => r.path)).toEqual([
      "docs/c.md",
      "specs/b.md",
      "specs/a.md",
      "insights/d.md",
    ]);
    expect(rows.map((r) => r.attached)).toEqual([true, true, false, false]);
  });

  it("shows an unlisted attached path as a missing row in its saved position, unless the listing is truncated (AC-67)", () => {
    const attached = ["specs/b.md", "gone/x.md", "docs/c.md"];

    const rows = buildContextRows(DOCUMENTS, attached, false);
    expect(rows.slice(0, 3).map((r) => r.path)).toEqual(attached);
    const gone = rows.find((r) => r.path === "gone/x.md");
    expect(gone).toMatchObject({ attached: true, missing: true });
    expect(rows.filter((r) => r.missing)).toHaveLength(1);

    const capped = buildContextRows(DOCUMENTS, attached, true);
    const unlisted = capped.find((r) => r.path === "gone/x.md");
    expect(unlisted).toMatchObject({ attached: true, missing: false });
    expect(capped.slice(0, 3).map((r) => r.path)).toEqual(attached);
  });

  it("filters rows by path substring, ignoring case (AC-25)", () => {
    const rows = buildContextRows(DOCUMENTS, [], false);

    expect(filterRows(rows, "SPECS/").map((r) => r.path)).toEqual(["specs/a.md", "specs/b.md"]);
    expect(filterRows(rows, "c.MD").map((r) => r.path)).toEqual(["docs/c.md"]);
    expect(filterRows(rows, "nothing")).toEqual([]);
    expect(filterRows(rows, "")).toHaveLength(rows.length);
  });

  it("sums tokens of attached listed documents, skipping missing rows and null tokens (AC-27)", () => {
    const rows = buildContextRows(
      DOCUMENTS,
      ["specs/a.md", "docs/c.md", "insights/d.md", "gone/x.md"],
      false,
    );

    // 10 + 30; insights/d.md has null tokens, gone/x.md is missing, specs/b.md is not attached.
    expect(attachedTokens(rows)).toBe(40);
    expect(attachedTokens(buildContextRows(DOCUMENTS, [], false))).toBe(0);
  });

  it("serializes paths under a '## Project context' heading in the given order (AC-34)", () => {
    const text = serializeAs(["docs/c.md", "specs/a.md"]);

    expect(text.startsWith("## Project context")).toBe(true);
    expect(text.indexOf("docs/c.md")).toBeGreaterThan(text.indexOf("## Project context"));
    expect(text.indexOf("specs/a.md")).toBeGreaterThan(text.indexOf("docs/c.md"));
  });
});
