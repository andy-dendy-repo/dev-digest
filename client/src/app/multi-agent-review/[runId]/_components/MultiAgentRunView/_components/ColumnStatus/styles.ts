import type { CSSProperties } from "react";

export const s = {
  wrap: { display: "flex", flexDirection: "column", gap: 10 } satisfies CSSProperties,
  running: {
    display: "flex",
    alignItems: "center",
    gap: 8,
    fontSize: 13,
    fontWeight: 600,
    color: "var(--accent-text)",
  } satisfies CSSProperties,
  failed: (cancelled: boolean): CSSProperties => ({
    fontSize: 13,
    fontWeight: 600,
    color: cancelled ? "var(--text-muted)" : "var(--crit)",
  }),
  error: {
    fontSize: 12.5,
    lineHeight: 1.5,
    color: "var(--text-secondary)",
    whiteSpace: "pre-wrap",
    overflowWrap: "anywhere",
  } satisfies CSSProperties,
} as const;
