/**
 * Cut the part of a raw unified diff a finding refers to (pure, no I/O).
 * Used to build an eval case's input from `diff.raw`.
 */

const HUNK_HEADER = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/;

/**
 * The hunk of `path` whose new-side range contains `line`; the whole file
 * block when no hunk does (`whole: true`); null when the diff has no block
 * for the file.
 */
export function hunkForLine(
  raw: string,
  path: string,
  line: number,
): { text: string; whole: boolean } | null {
  const block = fileBlock(raw, path);
  if (!block) return null;

  const lines = block.split('\n');
  const firstHunk = lines.findIndex((l) => l.startsWith('@@'));
  if (firstHunk === -1) return { text: block, whole: true };
  const header = lines.slice(0, firstHunk);

  // Split the block into hunks, each starting at its `@@` line.
  const hunks: { start: number; count: number; lines: string[] }[] = [];
  for (const l of lines.slice(firstHunk)) {
    const m = HUNK_HEADER.exec(l);
    if (m) hunks.push({ start: Number(m[1]), count: m[2] === undefined ? 1 : Number(m[2]), lines: [l] });
    else hunks[hunks.length - 1]!.lines.push(l);
  }

  const hit = hunks.find((h) => line >= h.start && line < h.start + Math.max(h.count, 1));
  if (!hit) return { text: block, whole: true };
  return { text: [...header, ...hit.lines].join('\n'), whole: false };
}

/** The `diff --git` block whose `+++ b/<path>` header names `path`. */
function fileBlock(raw: string, path: string): string | null {
  const blocks = raw.split(/^(?=diff --git )/m).filter((b) => b.startsWith('diff --git '));
  return (
    blocks.find((block) => {
      for (const l of block.split('\n')) {
        if (l.startsWith('@@')) return false;
        if (l.startsWith('+++ ')) return l === `+++ b/${path}`;
      }
      return false;
    }) ?? null
  );
}
