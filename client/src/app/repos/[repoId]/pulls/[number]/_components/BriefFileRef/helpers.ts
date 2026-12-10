/** Split a stored ref (`path`, `path:12`, `path:12-18`) into its path and start line; no line → null. */
export function parseBriefRef(ref: string): { path: string; line: number | null } {
  const m = /^(.+?)(?::(\d+)(?:-\d+)?)?$/.exec(ref);
  if (!m) return { path: ref, line: null };
  return { path: m[1]!, line: m[2] ? Number(m[2]) : null };
}
