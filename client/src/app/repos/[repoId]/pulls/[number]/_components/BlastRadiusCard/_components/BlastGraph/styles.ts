import type { CSSProperties } from "react";

export const s = {
  scroll: { overflowX: "auto" } satisfies CSSProperties,
  svg: { display: "block", maxWidth: "100%" } satisfies CSSProperties,
  legend: { display: "flex", flexWrap: "wrap", gap: 16, marginTop: 12, fontSize: 12.5, color: "var(--text-muted)" } satisfies CSSProperties,
  legendItem: { display: "inline-flex", alignItems: "center", gap: 6 } satisfies CSSProperties,
  dot: (color: string): CSSProperties => ({ width: 8, height: 8, borderRadius: 99, background: color, flexShrink: 0 }),
  dash: { width: 16, borderTop: "1.5px dashed var(--text-muted)", flexShrink: 0 } satisfies CSSProperties,
} as const;
