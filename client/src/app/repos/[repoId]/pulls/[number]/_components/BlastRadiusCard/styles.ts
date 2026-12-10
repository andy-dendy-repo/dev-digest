import type { CSSProperties } from "react";

export const s = {
  card: {
    border: "1px solid var(--border)",
    borderRadius: 8,
    background: "var(--bg-elevated)",
    padding: 18,
    marginBottom: 22,
  } satisfies CSSProperties,
  cardFlush: {
    border: "1px solid var(--border)",
    borderRadius: 8,
    background: "var(--bg-elevated)",
    padding: 18,
  } satisfies CSSProperties,
  summaryRow: { display: "flex", alignItems: "center", gap: 18, flexWrap: "wrap", marginBottom: 14 } satisfies CSSProperties,
  stats: { display: "flex", alignItems: "center", gap: 18, flexWrap: "wrap", margin: 0, padding: 0, listStyle: "none" } satisfies CSSProperties,
  stat: { display: "inline-flex", alignItems: "center", gap: 6, fontSize: 13.5, color: "var(--text-secondary)" } satisfies CSSProperties,
  statIcon: { color: "var(--text-muted)" } satisfies CSSProperties,
  toggle: { display: "inline-flex", gap: 4, marginLeft: "auto" } satisfies CSSProperties,
  headRow: { display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" } satisfies CSSProperties,
  error: { fontSize: 13.5, color: "var(--crit)", margin: 0 } satisfies CSSProperties,
  muted: { fontSize: 13, color: "var(--text-muted)", margin: "0 0 4px" } satisfies CSSProperties,
  skeletonStack: { display: "grid", gap: 10 } satisfies CSSProperties,
} as const;
