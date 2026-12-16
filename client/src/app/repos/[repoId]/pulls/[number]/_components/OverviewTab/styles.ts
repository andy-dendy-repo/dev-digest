import type { CSSProperties } from "react";

export const s = {
  /** Intent and Blast side by side (two equal columns from ~960 px of content), stacked below that — no media query. */
  briefRow: {
    display: "grid",
    gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 472px), 1fr))",
    gap: 16,
    marginBottom: 22,
  } satisfies CSSProperties,
  descriptionBox: {
    border: "1px solid var(--border)",
    borderRadius: 8,
    background: "var(--bg-elevated)",
    padding: 18,
    fontSize: 14,
    color: "var(--text-secondary)",
    whiteSpace: "pre-wrap",
    lineHeight: 1.55,
  } satisfies CSSProperties,
} as const;
