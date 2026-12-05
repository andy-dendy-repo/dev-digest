import type { CSSProperties } from "react";

export const s = {
  wrap: { marginTop: 16, paddingTop: 14, borderTop: "1px solid var(--border)" } satisfies CSSProperties,
  header: {
    width: "100%",
    display: "flex",
    alignItems: "center",
    gap: 10,
    padding: "9px 12px",
    border: "1px solid var(--border)",
    borderRadius: 6,
    background: "transparent",
    color: "var(--text-secondary)",
    cursor: "pointer",
    fontSize: 13.5,
    textAlign: "left",
  } satisfies CSSProperties,
  icon: { color: "var(--text-muted)", flexShrink: 0 } satisfies CSSProperties,
  chevron: { marginLeft: "auto", color: "var(--text-muted)", flexShrink: 0 } satisfies CSSProperties,
  list: { listStyle: "none", margin: "10px 0 0", padding: 0, display: "grid", gap: 8 } satisfies CSSProperties,
  item: { display: "flex", alignItems: "baseline", gap: 10, flexWrap: "wrap", fontSize: 13.5, color: "var(--text-secondary)" } satisfies CSSProperties,
  link: { color: "var(--accent-text)", textDecoration: "none" } satisfies CSSProperties,
  meta: { fontSize: 12.5, color: "var(--text-muted)" } satisfies CSSProperties,
  note: { fontSize: 13, color: "var(--text-muted)", margin: "10px 0 0" } satisfies CSSProperties,
  errorRow: { display: "flex", alignItems: "center", gap: 12, marginTop: 10 } satisfies CSSProperties,
  skeletonStack: { display: "grid", gap: 8, marginTop: 10 } satisfies CSSProperties,
} as const;
