import { describe, it, expect } from "vitest";
import type { FindingRecord, PrFile, ReviewRecord, SmartDiff } from "@devdigest/shared";
import {
  findingsByPath,
  flaggedPaths,
  groupFilesByRole,
  hasReview,
  latestFindingsPerAgent,
} from "./helpers";

function finding(id: string, file = "src/a.ts", line = 1): FindingRecord {
  return {
    id,
    severity: "WARNING",
    category: "bug",
    title: id,
    file,
    start_line: line,
    end_line: line,
    rationale: "r",
    confidence: 0.9,
    review_id: "rv",
    accepted_at: null,
    dismissed_at: null,
  };
}

function review(
  agent: string | null,
  at: string,
  findings: FindingRecord[],
  kind: "review" | "summary" = "review",
): ReviewRecord {
  return {
    id: `${agent}-${at}-${kind}`,
    pr_id: "pr",
    agent_id: agent,
    run_id: null,
    kind,
    verdict: null,
    summary: null,
    score: null,
    model: null,
    created_at: at,
    findings,
  };
}

const ids = (fs: FindingRecord[]) => fs.map((f) => f.id).sort();

function prFile(path: string): PrFile {
  return { path, additions: 1, deletions: 0, patch: "@@" } as unknown as PrFile;
}

function sd(groups: Partial<Record<string, { path: string; lines?: number[] }[]>>): SmartDiff {
  const order = ["core", "tests", "wiring", "docs", "boilerplate"] as const;
  return {
    groups: order.map((role) => ({
      role,
      files: (groups[role] ?? []).map((f) => ({
        path: f.path,
        additions: 1,
        deletions: 0,
        finding_lines: f.lines ?? [],
      })),
    })),
    split_suggestion: { too_big: false, total_lines: 0, proposed_splits: [] },
  };
}

describe("latestFindingsPerAgent", () => {
  it("keeps the newest review per agent, ignores summaries, null agent is one bucket", () => {
    const reviews = [
      review("A", "2026-01-01T00:00:00Z", [finding("a-old")]),
      review("A", "2026-01-03T00:00:00Z", [finding("a-new")]),
      review("A", "2026-01-09T00:00:00Z", [finding("a-sum")], "summary"),
      review("B", "2026-01-02T00:00:00Z", [finding("b")]),
      review(null, "2026-01-01T00:00:00Z", [finding("n-old")]),
      review(null, "2026-01-02T00:00:00Z", [finding("n-new")]),
    ];
    expect(ids(latestFindingsPerAgent(reviews))).toEqual(["a-new", "b", "n-new"]);
  });

  it("compares timestamps as instants (not strings) and keeps a null agent apart from an empty-string id", () => {
    const reviews = [
      // later string, earlier instant (08:00Z)
      review("A", "2026-01-01T10:00:00+02:00", [finding("a-early")]),
      review("A", "2026-01-01T09:00:00Z", [finding("a-late")]),
      review(null, "2026-01-01T00:00:00Z", [finding("null-agent")]),
      review("", "2026-01-01T00:00:00Z", [finding("empty-agent")]),
    ];
    expect(ids(latestFindingsPerAgent(reviews))).toEqual(["a-late", "empty-agent", "null-agent"]);
  });

  it("keeps dismissed findings, ignores input order, and returns [] for no reviews", () => {
    const reviews = [
      review("A", "2026-01-01T00:00:00Z", [finding("old")]),
      review("A", "2026-01-03T00:00:00Z", [
        finding("d", "src/a.ts", 2),
      ]),
    ];
    reviews[1]!.findings[0]!.dismissed_at = "2026-01-04T00:00:00Z";
    expect(ids(latestFindingsPerAgent(reviews))).toEqual(["d"]);
    expect(ids(latestFindingsPerAgent([...reviews].reverse()))).toEqual(["d"]);
    expect(latestFindingsPerAgent([])).toEqual([]);
  });
});

describe("findingsByPath", () => {
  it("groups findings by file path", () => {
    const map = findingsByPath([finding("1", "a.ts"), finding("2", "b.ts"), finding("3", "a.ts")]);
    expect(map.get("a.ts")!.map((f) => f.id)).toEqual(["1", "3"]);
    expect(map.get("b.ts")!.map((f) => f.id)).toEqual(["2"]);
    expect(map.get("c.ts")).toBeUndefined();
    expect(findingsByPath([]).size).toBe(0);
  });
});

describe("flaggedPaths", () => {
  it("collects paths with non-empty finding_lines; empty set without smart-diff", () => {
    const flagged = flaggedPaths(
      sd({ core: [{ path: "a.ts", lines: [3] }, { path: "b.ts" }], tests: [{ path: "a.test.ts", lines: [1, 2] }] }),
    );
    expect([...flagged].sort()).toEqual(["a.test.ts", "a.ts"]);
    expect(flaggedPaths(undefined).size).toBe(0);
  });
});

describe("groupFilesByRole", () => {
  it("returns null when there is no smart-diff", () => {
    expect(groupFilesByRole([prFile("a.ts")], undefined)).toBeNull();
  });

  it("follows server group order, drops empty groups, keeps PR order, unknown paths → core, counts files", () => {
    const smart = sd({
      core: [{ path: "src/a.ts", lines: [3, 7] }, { path: "src/b.ts" }],
      tests: [{ path: "src/a.test.ts", lines: [1] }],
      boilerplate: [{ path: "pnpm-lock.yaml" }],
    });
    const files = [
      prFile("pnpm-lock.yaml"),
      prFile("src/b.ts"),
      prFile("src/a.test.ts"),
      prFile("src/new-unknown.ts"),
      prFile("src/a.ts"),
    ];
    const groups = groupFilesByRole(files, smart)!;

    expect(groups.map((g) => g.role)).toEqual(["core", "tests", "boilerplate"]);
    expect(groups[0]!.files.map((f) => f.path)).toEqual(["src/b.ts", "src/new-unknown.ts", "src/a.ts"]);
    expect(groups[0]!.flaggedCount).toBe(1); // one file with two findings
    expect(groups[1]!.flaggedCount).toBe(1);
    expect(groups[2]!.flaggedCount).toBe(0);
    expect(groups[2]!.files.map((f) => f.path)).toEqual(["pnpm-lock.yaml"]);
  });
});

describe("hasReview", () => {
  it("is true only when a kind=review review exists", () => {
    expect(hasReview([])).toBe(false);
    expect(hasReview([review("A", "2026-01-01T00:00:00Z", [], "summary")])).toBe(false);
    expect(
      hasReview([
        review("A", "2026-01-01T00:00:00Z", [], "summary"),
        review("A", "2026-01-02T00:00:00Z", []),
      ]),
    ).toBe(true);
  });
});
