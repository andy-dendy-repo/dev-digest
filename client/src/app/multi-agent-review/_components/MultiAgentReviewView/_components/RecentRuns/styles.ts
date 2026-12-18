import type { CSSProperties } from "react";

export const s = {
  list: { display: "flex", flexDirection: "column", gap: 8 } satisfies CSSProperties,
  title: {
    fontSize: 11,
    fontWeight: 700,
    letterSpacing: "0.06em",
    textTransform: "uppercase",
    color: "var(--text-muted)",
    marginBottom: 10,
  } satisfies CSSProperties,
  row: {
    display: "flex",
    alignItems: "center",
    gap: 16,
    padding: "12px 16px",
    borderRadius: 8,
    border: "1px solid var(--border)",
    background: "var(--bg-elevated)",
    color: "var(--text-primary)",
    textDecoration: "none",
  } satisfies CSSProperties,
  pr: { flex: 1, minWidth: 0, fontSize: 14, fontWeight: 600 } satisfies CSSProperties,
  prNumber: { color: "var(--text-muted)", marginRight: 8 } satisfies CSSProperties,
  meta: { fontSize: 12.5, color: "var(--text-secondary)", whiteSpace: "nowrap" } satisfies CSSProperties,
  status: (running: boolean): CSSProperties => ({
    fontSize: 12.5,
    fontWeight: 600,
    whiteSpace: "nowrap",
    color: running ? "var(--accent-text)" : "var(--text-secondary)",
  }),
} as const;
