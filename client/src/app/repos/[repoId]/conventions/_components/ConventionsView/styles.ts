import type { CSSProperties } from "react";

const banner: CSSProperties = {
  display: "flex",
  gap: 8,
  flexWrap: "wrap",
  alignItems: "baseline",
  padding: "10px 14px",
  marginBottom: 14,
  borderRadius: 10,
  fontSize: 13,
};

/** Co-located styles for ConventionsView. */
export const s = {
  repoName: { color: "var(--accent-text)" } satisfies CSSProperties,
  notice: { ...banner, background: "var(--info-bg)", color: "var(--text-secondary)" } satisfies CSSProperties,
  alert: {
    ...banner,
    background: "var(--crit-bg)",
    border: "1px solid var(--crit-border)",
    color: "var(--text-primary)",
  } satisfies CSSProperties,
  success: { ...banner, background: "var(--ok-bg)", color: "var(--text-primary)" } satisfies CSSProperties,
  successLink: { color: "inherit", textDecoration: "underline" } satisfies CSSProperties,
  toolbar: { display: "flex", alignItems: "center", gap: 14, marginBottom: 16 } satisfies CSSProperties,
  count: { fontSize: 14, color: "var(--text-muted)" } satisfies CSSProperties,
  spacer: { flex: 1 } satisfies CSSProperties,
  list: { display: "flex", flexDirection: "column", gap: 18 } satisfies CSSProperties,
} as const;
