import type { CSSProperties } from "react";

/** Co-located styles for TargetStep. */
export const s = {
  wrap: { padding: 24 } satisfies CSSProperties,
  grid: { display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12, marginBottom: 24 } satisfies CSSProperties,
  card: (available: boolean): CSSProperties => ({
    display: "flex",
    alignItems: "center",
    gap: 12,
    padding: "14px 16px",
    borderRadius: 10,
    border: `1px solid ${available ? "var(--accent)" : "var(--border)"}`,
    background: available ? "var(--accent-bg)" : "var(--bg-surface)",
    opacity: available ? 1 : 0.55,
    cursor: available ? "default" : "not-allowed",
  }),
  cardText: { flex: 1, minWidth: 0 } satisfies CSSProperties,
  cardTitle: { fontSize: 14, fontWeight: 600 } satisfies CSSProperties,
  cardDesc: { fontSize: 12, color: "var(--text-muted)", marginTop: 2 } satisfies CSSProperties,
  invalid: { fontSize: 12, color: "var(--crit)", marginTop: 8 } satisfies CSSProperties,
} as const;
