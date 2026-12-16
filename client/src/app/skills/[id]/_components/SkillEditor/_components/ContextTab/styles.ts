import type { CSSProperties } from "react";

/** Co-located styles for the skill ContextTab. */
export const s = {
  title: { display: "flex", flexDirection: "column", gap: 2 } satisfies CSSProperties,
  h2: { fontSize: 18, fontWeight: 700 } satisfies CSSProperties,
  note: { fontSize: 13, color: "var(--text-muted)" } satisfies CSSProperties,
  serialize: { maxWidth: 1000, marginTop: 20 } satisfies CSSProperties,
  serializeLabel: { fontSize: 11, fontWeight: 700, letterSpacing: 0.6, textTransform: "uppercase", color: "var(--text-muted)", marginBottom: 6 } satisfies CSSProperties,
  pre: {
    margin: 0,
    padding: "12px 14px",
    borderRadius: 8,
    border: "1px solid var(--border)",
    background: "var(--bg-surface)",
    color: "var(--text-secondary)",
    fontSize: 12,
    whiteSpace: "pre-wrap",
    wordBreak: "break-all",
  } satisfies CSSProperties,
} as const;
