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
