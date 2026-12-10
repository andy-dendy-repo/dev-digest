import { withSearchParam } from "../search-params";
import type { PrMeta, ReviewRecord } from "@devdigest/shared";

/** The route is keyed by PR number, but every PR API by the row's uuid. */
export function prIdForNumber(pulls: readonly PrMeta[] | undefined, number: number): string | null {
  return pulls?.find((p) => p.number === number)?.id ?? null;
}

/** Findings across every review run (the "Agent runs" tab counter). */
export function countFindings(reviews: readonly ReviewRecord[]): number {
  return reviews.reduce((n, r) => n + r.findings.length, 0);
}

/** This PR page's URL with one query param set, or removed when `value` is null. */
export function prDetailHref(
  repoId: string,
  number: string | number,
  search: { toString(): string },
  key: string,
  value: string | null,
): string {
  return withSearchParam(`/repos/${repoId}/pulls/${number}`, search, key, value);
}

/** The Files changed tab targeting a file (and line when known); other params stay, an earlier line is dropped. */
export function diffTargetHref(
  repoId: string,
  number: string | number,
  search: { toString(): string },
  file: string,
  line: number | null,
): string {
  const params = new URLSearchParams(search.toString());
  params.set("tab", "diff");
  params.set("file", file);
  if (line == null) params.delete("line");
  else params.set("line", String(line));
  return `/repos/${repoId}/pulls/${number}?${params}`;
}

/** Switch tab: other params stay, but a Brief link's `file`/`line` target ends with the tab. */
export function tabHref(repoId: string, number: string | number, search: { toString(): string }, tab: string): string {
  const params = new URLSearchParams(search.toString());
  params.set("tab", tab);
  params.delete("file");
  params.delete("line");
  return `/repos/${repoId}/pulls/${number}?${params}`;
}

/** The Brief link target from the URL: `file`, and `line` only when a positive integer. */
export function parseDiffTarget(search: { get(key: string): string | null }): { file: string; line: number | null } | null {
  const file = search.get("file");
  if (!file) return null;
  const raw = search.get("line");
  const line = raw != null && /^\d+$/.test(raw) && Number(raw) > 0 ? Number(raw) : null;
  return { file, line };
}
