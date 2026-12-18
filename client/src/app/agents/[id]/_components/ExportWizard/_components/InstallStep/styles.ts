import type { CSSProperties } from "react";

/** Co-located styles for InstallStep. */
export const s = {
  wrap: { padding: 24, display: "flex", flexDirection: "column", gap: 14 } satisfies CSSProperties,
  option: (selected: boolean): CSSProperties => ({
    display: "block",
    padding: "16px 18px",
    borderRadius: 10,
    border: `1px solid ${selected ? "var(--accent)" : "var(--border)"}`,
    background: selected ? "var(--accent-bg)" : "var(--bg-surface)",
    cursor: "pointer",
  }),
  optionHead: { display: "flex", alignItems: "center", gap: 10, fontSize: 15, fontWeight: 600 } satisfies CSSProperties,
  optionAside: { marginLeft: "auto", fontSize: 12, fontWeight: 400, color: "var(--text-muted)" } satisfies CSSProperties,
  optionBody: { fontSize: 13, color: "var(--text-secondary)", marginTop: 8, lineHeight: 1.5 } satisfies CSSProperties,
  error: { fontSize: 13, color: "var(--crit)" } satisfies CSSProperties,
  done: { display: "flex", flexDirection: "column", alignItems: "center", gap: 10, padding: "30px 0", textAlign: "center" } satisfies CSSProperties,
  doneTitle: { fontSize: 16, fontWeight: 700 } satisfies CSSProperties,
  doneBody: { fontSize: 13, color: "var(--text-secondary)" } satisfies CSSProperties,
  link: { fontSize: 14, color: "var(--accent-text)" } satisfies CSSProperties,
} as const;
