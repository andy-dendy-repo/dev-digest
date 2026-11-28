import type { CSSProperties } from "react";

/** Co-located styles for ConventionSkillModal. */
export const s = {
  body: { padding: "20px 24px", display: "flex", flexDirection: "column", gap: 2 } satisfies CSSProperties,
  banner: {
    display: "flex",
    gap: 10,
    alignItems: "center",
    padding: "12px 16px",
    borderRadius: 10,
    background: "var(--accent-bg)",
    color: "var(--text-secondary)",
    fontSize: 14,
  } satisfies CSSProperties,
  repo: { color: "var(--accent-text)" } satisfies CSSProperties,
  row: { display: "grid", gridTemplateColumns: "1fr 1fr", gap: 20 } satisfies CSSProperties,
  enabled: { display: "flex", flexDirection: "column", gap: 8, fontSize: 13, color: "var(--text-muted)" } satisfies CSSProperties,
  enabledLabel: { display: "inline-flex", alignItems: "center", gap: 10, cursor: "pointer" } satisfies CSSProperties,
  footer: { display: "flex", alignItems: "center", gap: 10, width: "100%" } satisfies CSSProperties,
  footerNote: { marginRight: "auto", fontSize: 13, color: "var(--text-muted)", display: "inline-flex", gap: 6, alignItems: "center" } satisfies CSSProperties,
  error: { fontSize: 13, color: "var(--crit)", marginTop: 4 } satisfies CSSProperties,
  loading: { padding: "24px", color: "var(--text-muted)", fontSize: 14 } satisfies CSSProperties,
} as const;
