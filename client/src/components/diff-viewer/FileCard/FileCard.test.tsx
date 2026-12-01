import { describe, it, expect, vi } from "vitest";
import { screen, within } from "@testing-library/react";
import type { FindingRecord, PrFile } from "@devdigest/shared";
import { renderWithProviders } from "@/test/render";
import type { DiffFindingApi } from "../findings";
import { FileCard } from "./FileCard";

const PATCH = ["@@ -1,2 +1,3 @@", " const a = 1;", "+const b = retry();", " const c = 3;"].join("\n");
const FILE = { path: "src/retry.ts", additions: 1, deletions: 0, patch: PATCH } as unknown as PrFile;

function finding(id: string, title: string, line: number, severity: "CRITICAL" | "SUGGESTION"): FindingRecord {
  return {
    id,
    severity,
    category: "bug",
    title,
    file: "src/retry.ts",
    start_line: line,
    end_line: line,
    rationale: `why ${id}`,
    confidence: 0.9,
    kind: "finding",
    trifecta_components: null,
    evidence: null,
    review_id: "r1",
    accepted_at: null,
    dismissed_at: null,
  };
}

const INLINE = finding("f1", "Retry never backs off", 2, "CRITICAL");
const OUTSIDE = finding("f2", "Dispatch leaks sockets", 90, "SUGGESTION");

function api(over: Partial<DiffFindingApi> = {}): DiffFindingApi {
  return {
    byPath: new Map([["src/retry.ts", [INLINE, OUTSIDE]]]),
    flagged: new Set(["src/retry.ts"]),
    show: true,
    pending: false,
    onAction: vi.fn(),
    ...over,
  };
}

describe("FileCard findings", () => {
  it("shows the dot, severity label, the card under its line and the outside-patch block", async () => {
    const onAction = vi.fn();
    const { user } = renderWithProviders(<FileCard file={FILE} findings={api({ onAction })} />);

    expect(screen.getByRole("img", { name: "Has findings" })).toBeInTheDocument();
    expect(screen.getByText("blocker")).toBeInTheDocument();
    // The flagged line is a named group. The one style assertion is deliberate: the severity bar has no
    // other observable form, so this is the only guard for it.
    const flaggedLine = screen.getByRole("group", { name: "blocker finding on line 2" });
    expect(flaggedLine.style.boxShadow).toContain("var(--crit)");
    expect(screen.queryByRole("group", { name: /finding on line 3/ })).not.toBeInTheDocument();
    expect(screen.getByText("Retry never backs off")).toBeInTheDocument();
    expect(screen.getByText(/Outside the patch/)).toBeInTheDocument();
    expect(screen.getByText("Dispatch leaks sockets")).toBeInTheDocument();
    expect(screen.getByText("src/retry.ts")).toBeInTheDocument();

    await user.click(within(screen.getByRole("group", { name: "Findings on line 2" })).getByRole("button", { name: "Accept" }));
    expect(onAction).toHaveBeenCalledWith(INLINE, "accept");
  });

  it("hides the cards but keeps the line label when comments are hidden", () => {
    renderWithProviders(<FileCard file={FILE} findings={api({ show: false })} />);
    expect(screen.queryByText("Retry never backs off")).not.toBeInTheDocument();
    expect(screen.queryByText("Dispatch leaks sockets")).not.toBeInTheDocument();
    expect(screen.getByText("blocker")).toBeInTheDocument();
  });

  it("renders no dot and no label without the findings prop", () => {
    renderWithProviders(<FileCard file={FILE} />);
    expect(screen.queryByRole("img", { name: "Has findings" })).not.toBeInTheDocument();
    expect(screen.queryByText("blocker")).not.toBeInTheDocument();
  });
});
