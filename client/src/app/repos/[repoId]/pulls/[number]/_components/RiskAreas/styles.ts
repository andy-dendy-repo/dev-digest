import type { CSSProperties } from "react";

export const s = {
  list: { listStyle: "none", margin: 0, padding: 0, display: "grid", gap: 8 } satisfies CSSProperties,
  row: {
    border: "1px solid var(--border)",
    borderRadius: 8,
    background: "var(--bg-surface)",
    padding: "8px 10px",
  } satisfies CSSProperties,
  head: { display: "flex", alignItems: "flex-start", gap: 10 } satisfies CSSProperties,
  icon: (color: string): CSSProperties => ({ color, flexShrink: 0, marginTop: 2 }),
  text: { flex: 1, minWidth: 0, display: "grid", gap: 2 } satisfies CSSProperties,
  title: { fontSize: 13.5, fontWeight: 600, color: "var(--text-primary)", lineHeight: 1.35 } satisfies CSSProperties,
  refs: { display: "flex", flexWrap: "wrap", gap: "2px 12px" } satisfies CSSProperties,
  chevron: {
    background: "none",
    border: "none",
    padding: 2,
    color: "var(--text-muted)",
    cursor: "pointer",
    display: "grid",
    placeItems: "center",
    flexShrink: 0,
  } satisfies CSSProperties,
  chevronIcon: (open: boolean): CSSProperties => ({
    transform: open ? "rotate(180deg)" : undefined,
    transition: "transform .12s",
  }),
  explanation: {
    margin: "8px 0 0 26px",
    fontSize: 13,
    lineHeight: 1.5,
    color: "var(--text-secondary)",
    whiteSpace: "pre-wrap",
  } satisfies CSSProperties,
  notice: { margin: "6px 0 0 26px", fontSize: 12.5, color: "var(--warn)" } satisfies CSSProperties,
  muted: { fontSize: 13, color: "var(--text-muted)", margin: 0 } satisfies CSSProperties,
  skeletonRow: { display: "grid", gap: 6, padding: "8px 10px", border: "1px solid var(--border)", borderRadius: 8 } satisfies CSSProperties,
  /** Visually hidden, still read by screen readers (severity is never colour alone). */
  srOnly: {
    position: "absolute",
    width: 1,
    height: 1,
    overflow: "hidden",
    clip: "rect(0 0 0 0)",
    whiteSpace: "nowrap",
  } satisfies CSSProperties,
} as const;
