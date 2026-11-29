/** Pure helpers for the Versions tab: a line diff of two skill bodies, as the
    unified-diff patch the shared DiffViewer renders. */
import type { SkillVersion } from "@devdigest/shared";

export interface BodyDiff {
  /** Unified-diff hunks (no file headers); "" when the texts are equal. */
  patch: string;
  additions: number;
  deletions: number;
}

type Op = { kind: "ctx" | "add" | "del"; text: string };

/** Lines of context around each change, as in `git diff`. */
const CONTEXT = 3;
/** Above this many LCS cells the middle is shown as one replace (bodies are ≤ 64 KiB). */
const MAX_CELLS = 4_000_000;

function splitLines(text: string): string[] {
  return text === "" ? [] : text.split("\n");
}

/** Line operations turning `a` into `b` (longest common subsequence). */
function lineOps(a: string[], b: string[]): Op[] {
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;

  const midA = a.slice(head, a.length - tail);
  const midB = b.slice(head, b.length - tail);
  const ops: Op[] = a.slice(0, head).map((text) => ({ kind: "ctx", text }));

  const n = midA.length;
  const m = midB.length;
  if (n * m > MAX_CELLS) {
    ops.push(...midA.map((text): Op => ({ kind: "del", text })), ...midB.map((text): Op => ({ kind: "add", text })));
  } else {
    // lcs[i][j] = LCS length of midA[i..] and midB[j..], row-major in one array.
    const w = m + 1;
    const lcs = new Uint32Array((n + 1) * w);
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        lcs[i * w + j] =
          midA[i] === midB[j] ? lcs[(i + 1) * w + j + 1]! + 1 : Math.max(lcs[(i + 1) * w + j]!, lcs[i * w + j + 1]!);
      }
    }
    let i = 0;
    let j = 0;
    while (i < n || j < m) {
      if (i < n && j < m && midA[i] === midB[j]) {
        ops.push({ kind: "ctx", text: midA[i]! });
        i++;
        j++;
      } else if (i < n && (j === m || lcs[(i + 1) * w + j]! >= lcs[i * w + j + 1]!)) {
        // Deletions first on a tie, as in `git diff`.
        ops.push({ kind: "del", text: midA[i]! });
        i++;
      } else {
        ops.push({ kind: "add", text: midB[j]! });
        j++;
      }
    }
  }
  ops.push(...a.slice(a.length - tail).map((text): Op => ({ kind: "ctx", text })));
  return ops;
}

/** Diff `before` → `after` as unified hunks with line numbers. */
export function bodyDiff(before: string, after: string): BodyDiff {
  const ops = lineOps(splitLines(before), splitLines(after));
  const additions = ops.filter((o) => o.kind === "add").length;
  const deletions = ops.filter((o) => o.kind === "del").length;
  if (additions + deletions === 0) return { patch: "", additions, deletions };

  // 1-based old/new line number at each op.
  const oldNo: number[] = [];
  const newNo: number[] = [];
  let o = 1;
  let nn = 1;
  for (const op of ops) {
    oldNo.push(o);
    newNo.push(nn);
    if (op.kind !== "add") o++;
    if (op.kind !== "del") nn++;
  }

  // Group changes whose context windows touch into one hunk.
  const changed = ops.flatMap((op, idx) => (op.kind === "ctx" ? [] : [idx]));
  const hunks: [number, number][] = [];
  for (const idx of changed) {
    const start = Math.max(0, idx - CONTEXT);
    const end = Math.min(ops.length - 1, idx + CONTEXT);
    const last = hunks[hunks.length - 1];
    if (last && start <= last[1] + 1) last[1] = end;
    else hunks.push([start, end]);
  }

  const out: string[] = [];
  for (const [start, end] of hunks) {
    const slice = ops.slice(start, end + 1);
    const oldCount = slice.filter((op) => op.kind !== "add").length;
    const newCount = slice.filter((op) => op.kind !== "del").length;
    out.push(`@@ -${oldNo[start]},${oldCount} +${newNo[start]},${newCount} @@`);
    for (const op of slice) out.push(`${op.kind === "add" ? "+" : op.kind === "del" ? "-" : " "}${op.text}`);
  }
  return { patch: out.join("\n"), additions, deletions };
}

/**
 * Each version diffed against the one before it, keyed by version. `list` is
 * newest first (as the API returns it); the oldest is diffed against "".
 */
export function versionDiffs(list: readonly SkillVersion[]): Map<number, BodyDiff> {
  return new Map(list.map((v, i) => [v.version, bodyDiff(list[i + 1]?.body ?? "", v.body)]));
}
