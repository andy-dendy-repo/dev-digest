/* project-context.ts — pure helpers for the Project Context screens (the page,
   the agent/skill Context tabs). Rows are derived during render, never stored. */
import type { ProjectContextDocType, ProjectContextDocument } from "@devdigest/shared";

/** One row of a Context list: a listed document, or an attached path the listing no longer has. */
export interface ContextRow {
  path: string;
  attached: boolean;
  /** Attached, but not in the listing (and the listing is complete). */
  missing: boolean;
  /** null: unreadable, or a missing row. */
  tokens: number | null;
  /** null for a missing row (its file is gone, so its folder kind is unknown). */
  type: ProjectContextDocType | null;
}

/**
 * Attached paths first, in saved order (an unlisted one keeps its place and is
 * `missing`, unless the listing is truncated: then it may simply be beyond the
 * cap), then the unattached documents in listing order.
 */
export function buildContextRows(
  documents: readonly ProjectContextDocument[],
  attached: readonly string[],
  truncated: boolean,
): ContextRow[] {
  const byPath = new Map(documents.map((d) => [d.path, d]));
  const attachedSet = new Set(attached);
  const head = attached.map((path): ContextRow => {
    const doc = byPath.get(path);
    return {
      path,
      attached: true,
      missing: !doc && !truncated,
      tokens: doc?.tokens ?? null,
      type: doc?.type ?? null,
    };
  });
  const tail = documents
    .filter((d) => !attachedSet.has(d.path))
    .map((d): ContextRow => ({ path: d.path, attached: false, missing: false, tokens: d.tokens, type: d.type }));
  return [...head, ...tail];
}

/** Case-insensitive substring match on the path; an empty filter keeps every row. */
export function filterRows(rows: readonly ContextRow[], text: string): ContextRow[] {
  const q = text.trim().toLowerCase();
  return q ? rows.filter((r) => r.path.toLowerCase().includes(q)) : [...rows];
}

/** Tokens of the attached documents that exist and are readable. */
export function attachedTokens(rows: readonly ContextRow[]): number {
  return rows.reduce((sum, r) => (r.attached && !r.missing && r.tokens != null ? sum + r.tokens : sum), 0);
}

/** File name and directory of a repository-relative POSIX path ("" dir for a top-level file). */
export function splitPath(path: string): { name: string; dir: string } {
  const i = path.lastIndexOf("/");
  return i < 0 ? { name: path, dir: "" } : { name: path.slice(i + 1), dir: path.slice(0, i) };
}

/** Move an item from one index to another (out-of-range or no-op moves return the same list). */
export function moveItem<T>(items: readonly T[], from: number, to: number): T[] {
  const next = [...items];
  if (from === to || from < 0 || to < 0 || from >= next.length || to >= next.length) return next;
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item as T);
  return next;
}

/** The prompt heading the run uses, and so the "Serializes as" preview of a skill's documents. */
const SERIALIZED_HEADING = "## Project context";

/** The attached paths as the prompt section lists them: a heading, then one path per line. */
export function serializeAs(paths: readonly string[]): string {
  return [SERIALIZED_HEADING, ...paths].join("\n");
}
