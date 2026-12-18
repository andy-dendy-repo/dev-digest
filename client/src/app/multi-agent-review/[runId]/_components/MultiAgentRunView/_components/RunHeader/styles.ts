import type { CSSProperties } from "react";

export const s = {
  wrap: { display: "flex", flexDirection: "column", gap: 10, marginBottom: 20 } satisfies CSSProperties,
  top: { display: "flex", alignItems: "center", gap: 14, flexWrap: "wrap" } satisfies CSSProperties,
  configure: {
    display: "inline-flex",
    alignItems: "center",
    gap: 6,
    padding: "5px 10px",
    borderRadius: 7,
    border: "1px solid var(--border-strong)",
    fontSize: 12.5,
    color: "var(--text-primary)",
    textDecoration: "none",
  } satisfies CSSProperties,
  title: { fontSize: 20, fontWeight: 700, letterSpacing: "-0.02em" } satisfies CSSProperties,
  selected: { fontSize: 12.5, color: "var(--text-muted)" } satisfies CSSProperties,
  switch: { marginLeft: "auto", display: "flex", gap: 6 } satisfies CSSProperties,
  bottom: { display: "flex", alignItems: "center", gap: 12, justifyContent: "space-between", flexWrap: "wrap" } satisfies CSSProperties,
  pr: { fontSize: 14, color: "var(--text-secondary)" } satisfies CSSProperties,
  prNumber: { color: "var(--text-muted)", marginRight: 8 } satisfies CSSProperties,
  totals: { fontSize: 12.5, color: "var(--text-muted)" } satisfies CSSProperties,
} as const;
