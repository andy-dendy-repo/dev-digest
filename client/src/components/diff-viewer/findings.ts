/* Findings inside the diff — pure helpers + the API shape the viewer needs.
   The viewer stays hook-free: the Files changed tab builds this and passes it in. */
import type { FindingActionKind, FindingRecord } from "@devdigest/shared";
import type { Severity } from "@devdigest/ui";
import { severityRank } from "@/lib/findings-severity";
import { lineKey, partitionByKey } from "./lineAnchors";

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
  findings: FindingRecord[],
  renderedKeys: Set<string>,
): { matched: Map<string, FindingRecord[]>; outside: FindingRecord[] } {
  const { matched, unmatched } = partitionByKey(findings, findingKey, renderedKeys);
  return { matched, outside: unmatched };
}

/** The most severe severity among the findings (INFO / unknown rank last). */
export function mostSevere(findings: FindingRecord[]): Severity {
  const best = [...findings].sort((a, b) => severityRank(a.severity) - severityRank(b.severity))[0];
  return best?.severity ?? "INFO";
}
