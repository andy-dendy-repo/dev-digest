import type { CSSProperties } from "react";

export const s = {
  card: {
    border: "1px solid var(--border)",
    borderRadius: 8,
    background: "var(--bg-elevated)",
    padding: 18,
    marginBottom: 22,
  } satisfies CSSProperties,
  list: { listStyle: "none", margin: 0, padding: 0, display: "grid", gap: 8 } satisfies CSSProperties,
  item: { display: "flex", alignItems: "center", flexWrap: "wrap", gap: "2px 8px", fontSize: 13.5, lineHeight: 1.5 } satisfies CSSProperties,
  titleRow: { display: "inline-flex", alignItems: "center", gap: 8 } satisfies CSSProperties,
  marker: { color: "var(--accent-text)", fontSize: 12, lineHeight: 1 } satisfies CSSProperties,
  reason: { color: "var(--text-secondary)" } satisfies CSSProperties,
  notice: { flexBasis: "100%", margin: "0 0 0 19px", fontSize: 12.5, color: "var(--warn)" } satisfies CSSProperties,
  muted: { fontSize: 13, color: "var(--text-muted)", margin: 0 } satisfies CSSProperties,
  skeletonStack: { display: "grid", gap: 10 } satisfies CSSProperties,
} as const;
