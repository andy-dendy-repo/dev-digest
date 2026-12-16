import type { CSSProperties } from "react";

export const s = {
  section: { marginBottom: 22 } satisfies CSSProperties,
  live: { fontSize: 12.5, color: "var(--text-muted)", margin: "-6px 0 8px", minHeight: 0 } satisfies CSSProperties,
  card: {
    display: "flex",
    alignItems: "flex-start",
    justifyContent: "space-between",
    gap: 18,
    padding: 18,
    borderRadius: 10,
    border: "1px solid var(--border)",
    background: "var(--bg-elevated)",
  } satisfies CSSProperties,
  cardBody: { flex: 1, minWidth: 0, display: "grid", gap: 10 } satisfies CSSProperties,
  text: { margin: 0, fontSize: 14, lineHeight: 1.55, color: "var(--text-secondary)" } satisfies CSSProperties,
  error: { margin: 0, fontSize: 13.5, color: "var(--crit)" } satisfies CSSProperties,
  link: { color: "var(--accent-text)", textDecoration: "underline" } satisfies CSSProperties,
} as const;
