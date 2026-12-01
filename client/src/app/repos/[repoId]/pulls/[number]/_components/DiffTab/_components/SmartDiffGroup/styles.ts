import type { CSSProperties } from "react";
import { PR_HEADER_HEIGHT_VAR } from "../../../pr-layout";

export const s = {
  header: {
    position: "sticky",
    // Stick just below the sticky PR header (its height is published by PrDetailHeader).
    top: `var(${PR_HEADER_HEIGHT_VAR}, 0px)`,
    zIndex: 4,
    display: "flex",
    alignItems: "center",
    gap: 10,
    padding: "8px 12px",
    background: "var(--bg-surface)",
    border: "1px solid var(--border)",
    borderRadius: 7,
    cursor: "pointer",
  } satisfies CSSProperties,
  toggle: {
    display: "inline-flex",
    alignItems: "center",
    gap: 8,
    padding: 0,
    border: "none",
    background: "transparent",
    cursor: "pointer",
    color: "var(--text-primary)",
    fontSize: 14,
    fontWeight: 700,
  } satisfies CSSProperties,
  chevron: (open: boolean): CSSProperties => ({
    color: "var(--text-muted)",
    transform: open ? "rotate(90deg)" : "none",
    transition: "transform .12s",
  }),
  square: (color: string): CSSProperties => ({
    width: 9,
    height: 9,
    borderRadius: 2,
    background: color,
    flexShrink: 0,
  }),
  description: { fontSize: 12.5, color: "var(--text-muted)" } satisfies CSSProperties,
  spacer: { flex: 1 } satisfies CSSProperties,
  flagged: (hasFindings: boolean): CSSProperties => ({
    fontSize: 12.5,
    fontWeight: 600,
    color: hasFindings ? "var(--crit)" : "var(--text-muted)",
  }),
  count: { fontSize: 12.5, color: "var(--text-muted)" } satisfies CSSProperties,
  body: { marginTop: 8 } satisfies CSSProperties,
};
