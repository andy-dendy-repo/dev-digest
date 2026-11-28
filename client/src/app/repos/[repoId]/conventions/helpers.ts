/* Pure helpers for the Conventions page. */
import type { ConventionCandidate } from "@devdigest/shared";
import { githubBlobUrl } from "@/lib/github-urls";

/** `src/a.ts:23-31` · `src/a.ts:4` · `src/a.ts`. */
export function evidenceLabel(c: Pick<ConventionCandidate, "evidence_path" | "evidence_start_line" | "evidence_end_line">): string {
  const start = c.evidence_start_line;
  if (!start) return c.evidence_path;
  const end = c.evidence_end_line;
  return end && end !== start ? `${c.evidence_path}:${start}-${end}` : `${c.evidence_path}:${start}`;
}

/** GitHub blob link to the evidence lines on the repo's default branch, or undefined without a repo. */
export function evidenceUrl(
  c: Pick<ConventionCandidate, "evidence_path" | "evidence_start_line" | "evidence_end_line">,
  repo: { full_name: string; default_branch: string } | null | undefined,
): string | undefined {
  if (!repo || !c.evidence_path) return undefined;
  return githubBlobUrl(
    repo.full_name,
    repo.default_branch,
    c.evidence_path,
    c.evidence_start_line ?? undefined,
    c.evidence_end_line ?? undefined,
  );
}

/** Confidence bar colour: green ≥ 85%, amber ≥ 65%, muted below (as `ConfidenceNum`). */
export function confidenceColor(confidence: number): string {
  const pct = Math.round(confidence * 100);
  return pct >= 85 ? "var(--ok)" : pct >= 65 ? "var(--warn)" : "var(--text-muted)";
}

export function acceptedIds(candidates: ConventionCandidate[]): string[] {
  return candidates.filter((c) => c.status === "accepted").map((c) => c.id);
}
