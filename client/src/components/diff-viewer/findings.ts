/* Findings inside the diff — pure helpers + the API shape the viewer needs.
   The viewer stays hook-free: the Files changed tab builds this and passes it in. */
import type { FindingActionKind, FindingRecord } from "@devdigest/shared";
import type { Severity } from "@devdigest/ui";
import { severityRank } from "@/lib/findings-severity";
import { lineKey, partitionByKey } from "./line-anchors";

/** What the viewer needs to show the latest findings under their lines. */
export interface DiffFindingApi {
  /** Findings keyed by file path. */
  byPath: ReadonlyMap<string, FindingRecord[]>;
  /** Paths that get the "has findings" dot. */
  flagged: ReadonlySet<string>;
  /** When false, finding cards are hidden (the line bar and label stay). */
  show: boolean;
  pending: boolean;
  onAction: (finding: FindingRecord, action: FindingActionKind) => void;
  /** github.com link for the finding's lines; omitted → plain text. */
  fileHref?: (finding: FindingRecord) => string | undefined;
}

/** Findings sit on the new side of the diff. */
export function findingKey(f: Pick<FindingRecord, "start_line">): string | null {
  return lineKey("RIGHT", f.start_line);
}

/** Findings on a rendered line vs. the ones outside the patch. */
export function partitionFindings(
  findings: readonly FindingRecord[],
  renderedKeys: ReadonlySet<string>,
): { matched: Map<string, FindingRecord[]>; outside: FindingRecord[] } {
  const { matched, unmatched } = partitionByKey(findings, findingKey, renderedKeys);
  return { matched, outside: unmatched };
}

/** The most severe severity among the findings; INFO when there are none (or an unknown severity ranks last). */
export function mostSevere(findings: readonly FindingRecord[]): Severity {
  let best: FindingRecord | undefined;
  for (const f of findings) {
    if (!best || severityRank(f.severity) < severityRank(best.severity)) best = f;
  }
  return best?.severity ?? "INFO";
}
