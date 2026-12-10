import type { CSSProperties } from "react";

export const s = {
  stack: { display: "grid", gap: 8, marginTop: 10 } satisfies CSSProperties,
  note: { margin: 0, fontSize: 12.5, color: "var(--text-muted)" } satisfies CSSProperties,
  outdated: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
    padding: "8px 12px",
    borderRadius: 6,
    background: "var(--warn-bg)",
    color: "var(--warn)",
    fontSize: 13,
  } satisfies CSSProperties,
  /** First in the banner's right-hand flex column, at its right edge. */
  refresh: { order: -1, alignSelf: "flex-end" } satisfies CSSProperties,
  tokens: { fontSize: 12, color: "var(--text-muted)", whiteSpace: "nowrap" } satisfies CSSProperties,
} as const;
