import type { FindingRecord, ReviewRecord } from "@devdigest/shared";

/** Blockers = CRITICAL findings nobody dismissed (what the CI gate fails on). */
export function countBlockers(findings: readonly Pick<FindingRecord, "severity" | "dismissed_at">[]): number {
  return findings.filter((f) => f.severity === "CRITICAL" && !f.dismissed_at).length;
}

/** The newest review (kind `review`, any agent) by `created_at`; summary records are ignored. */
export function latestCompletedReview(reviews: readonly ReviewRecord[]): ReviewRecord | null {
  let latest: ReviewRecord | null = null;
  for (const r of reviews) {
    if (r.kind !== "review") continue;
    if (!latest || Date.parse(r.created_at) > Date.parse(latest.created_at)) latest = r;
  }
  return latest;
}
