import type { FindingRecord, PrFile, ReviewRecord, SmartDiff, SmartDiffRole } from "@devdigest/shared";

export interface RoleGroup {
  role: SmartDiffRole;
  files: PrFile[];
  /** Files (not findings) in the group that carry at least one finding. */
  flaggedCount: number;
}

/**
 * The findings to show inline: per agent, only the newest `kind='review'` review
 * (a re-run replaces the previous one). `agent_id: null` is one bucket. Dismissed
 * and accepted findings are kept; the card shows their status.
 */
export function latestFindingsPerAgent(reviews: ReviewRecord[]): FindingRecord[] {
  const newest = new Map<string | null, { at: number; review: ReviewRecord }>();
  for (const r of reviews) {
    if (r.kind !== "review") continue;
    const at = Date.parse(r.created_at);
    const cur = newest.get(r.agent_id);
    if (!cur || at > cur.at) newest.set(r.agent_id, { at, review: r });
  }
  return [...newest.values()].flatMap((e) => e.review.findings);
}

export function findingsByPath(findings: FindingRecord[]): Map<string, FindingRecord[]> {
  const map = new Map<string, FindingRecord[]>();
  for (const f of findings) {
    const list = map.get(f.file);
    if (list) list.push(f);
    else map.set(f.file, [f]);
  }
  return map;
}

/** Paths that have at least one finding line, per the server's smart-diff. */
export function flaggedPaths(smartDiff?: SmartDiff): Set<string> {
  const paths = new Set<string>();
  for (const g of smartDiff?.groups ?? []) {
    for (const f of g.files) if (f.finding_lines.length > 0) paths.add(f.path);
  }
  return paths;
}

/**
 * Buckets the PR's files (which carry the patches) by the role the server assigned.
 * Group order is the server's, empty groups are dropped, files keep their PR-detail
 * order and a path the server didn't list falls into `core`. `null` = no smart-diff yet.
 */
export function groupFilesByRole(files: PrFile[], smartDiff?: SmartDiff): RoleGroup[] | null {
  if (!smartDiff) return null;
  const roleOf = new Map<string, SmartDiffRole>();
  for (const g of smartDiff.groups) for (const f of g.files) roleOf.set(f.path, g.role);
  const flagged = flaggedPaths(smartDiff);

  const buckets = new Map<SmartDiffRole, PrFile[]>();
  for (const file of files) {
    const role = roleOf.get(file.path) ?? "core";
    const list = buckets.get(role);
    if (list) list.push(file);
    else buckets.set(role, [file]);
  }

  const groups: RoleGroup[] = [];
  for (const { role } of smartDiff.groups) {
    const bucket = buckets.get(role);
    if (!bucket || groups.some((g) => g.role === role)) continue;
    groups.push({ role, files: bucket, flaggedCount: bucket.filter((f) => flagged.has(f.path)).length });
  }
  // A path that fell back to `core` while the server sent no core group.
  const core = buckets.get("core");
  if (core && !groups.some((g) => g.role === "core")) {
    groups.unshift({ role: "core", files: core, flaggedCount: core.filter((f) => flagged.has(f.path)).length });
  }
  return groups;
}

export function hasReview(reviews: ReviewRecord[]): boolean {
  return reviews.some((r) => r.kind === "review");
}

/** The role group that contains `path`, or null when no group does. */
export function groupOfTarget(groups: readonly RoleGroup[], path: string): SmartDiffRole | null {
  return groups.find((g) => g.files.some((f) => f.path === path))?.role ?? null;
}
