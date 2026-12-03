/* Line anchors — which diff lines can host an item (comment thread, finding),
   keyed `${side}:${line}`. Pure helpers shared by comments and findings. */
import type { Line } from "./helpers";

/** `${side}:${line}` — the key a thread/line is matched on. */
export function lineKey(side: "LEFT" | "RIGHT", line: number | null | undefined): string | null {
  return line == null ? null : `${side}:${line}`;
}

/** Keys a parsed line can host a thread on (RIGHT=new line, LEFT=old line). */
export function keysForLine(ln: Line): string[] {
  const keys: string[] = [];
  if (ln.kind === "add" || ln.kind === "ctx") {
    const k = lineKey("RIGHT", ln.newNo);
    if (k) keys.push(k);
  }
  if (ln.kind === "del" || ln.kind === "ctx") {
    const k = lineKey("LEFT", ln.oldNo);
    if (k) keys.push(k);
  }
  return keys;
}

/** Every key a rendered line can host an item on. */
export function renderedKeysFor(lines: readonly Line[]): Set<string> {
  const keys = new Set<string>();
  for (const ln of lines) for (const k of keysForLine(ln)) keys.add(k);
  return keys;
}

/**
 * Split items into those whose key matches a rendered line and the rest. The
 * rest is surfaced separately so nothing is silently dropped.
 */
export function partitionByKey<T>(
  items: readonly T[],
  keyOf: (item: T) => string | null,
  renderedKeys: ReadonlySet<string>,
): { matched: Map<string, T[]>; unmatched: T[] } {
  const matched = new Map<string, T[]>();
  const unmatched: T[] = [];
  for (const item of items) {
    const key = keyOf(item);
    if (key && renderedKeys.has(key)) {
      const list = matched.get(key) ?? [];
      list.push(item);
      matched.set(key, list);
    } else {
      unmatched.push(item);
    }
  }
  return { matched, unmatched };
}
