const HUNK_HEADER = /^@@ -\d+(,\d+)? \+\d+(,\d+)? @@.*$/;

/** Only the `@@ … @@` header lines of a unified-diff patch (never change/context lines). */
export function extractHunkHeaders(patch: string, max = 20): string[] {
  const out: string[] = [];
  for (const line of patch.split('\n')) {
    if (HUNK_HEADER.test(line)) {
      out.push(line);
      if (out.length >= max) break;
    }
  }
  return out;
}
