/** `path` with one query param set (or removed when `value` is null), other params preserved. */
export function withSearchParam(
  path: string,
  search: { toString(): string } | null | undefined,
  key: string,
  value: string | null,
): string {
  const sp = new URLSearchParams(search?.toString() ?? "");
  if (value == null) sp.delete(key);
  else sp.set(key, value);
  const qs = sp.toString();
  return `${path}${qs ? `?${qs}` : ""}`;
}
