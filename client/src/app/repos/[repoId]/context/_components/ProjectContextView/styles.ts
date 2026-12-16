import type { CSSProperties } from "react";

/** Co-located styles for ProjectContextView. */
export const s = {
  notice: {
    fontSize: 13,
    color: "var(--text-secondary)",
    background: "var(--info-bg)",
    borderRadius: 10,
    padding: "10px 14px",
    marginBottom: 14,
  } satisfies CSSProperties,
  panes: { display: "grid", gridTemplateColumns: "minmax(260px, 340px) 1fr", gap: 20, alignItems: "start" } satisfies CSSProperties,
  pane: {
    border: "1px solid var(--border)",
    borderRadius: 10,
    background: "var(--bg-elevated)",
    padding: 12,
    minHeight: 240,
  } satisfies CSSProperties,
  previewHead: { display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", marginBottom: 12 } satisfies CSSProperties,
  previewPath: { fontSize: 13, fontWeight: 600, flex: 1, minWidth: 0 } satisfies CSSProperties,
  usedBy: { fontSize: 12, color: "var(--text-muted)" } satisfies CSSProperties,
  hint: { fontSize: 13, color: "var(--text-muted)" } satisfies CSSProperties,
  stack: { display: "flex", flexDirection: "column", gap: 8 } satisfies CSSProperties,
  footer: { marginTop: 14, fontSize: 13, color: "var(--text-muted)" } satisfies CSSProperties,
} as const;
