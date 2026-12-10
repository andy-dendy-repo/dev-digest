import { describe, it, expect } from "vitest";
import { review } from "./test-fixtures";
import { countBlockers, latestCompletedReview } from "./review-verdict";

describe("countBlockers", () => {
  it("counts CRITICAL findings that are not dismissed", () => {
    expect(
      countBlockers([
        { severity: "CRITICAL", dismissed_at: null },
        { severity: "CRITICAL", dismissed_at: "2026-06-11T00:00:00Z" },
        { severity: "WARNING", dismissed_at: null },
      ]),
    ).toBe(1);
  });
});

describe("latestCompletedReview", () => {
  it("picks the newest review across agents and ignores summary records (SPEC-02 AC-21)", () => {
    const old = review({ id: "old", agent_id: "a1", created_at: "2026-06-11T10:00:00.000Z" });
    const newest = review({ id: "newest", agent_id: "a2", created_at: "2026-06-11T12:00:00.000Z" });
    const newerSummary = review({ id: "sum", kind: "summary", created_at: "2026-06-11T13:00:00.000Z" });

    expect(latestCompletedReview([old, newerSummary, newest])?.id).toBe("newest");
    expect(latestCompletedReview([newest, old])?.id).toBe("newest");
  });

  it("is null when there is no review of kind review", () => {
    expect(latestCompletedReview([]) ?? null).toBeNull();
    expect(latestCompletedReview([review({ id: "sum", kind: "summary" })]) ?? null).toBeNull();
  });
});
