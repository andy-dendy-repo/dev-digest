import type { CSSProperties } from "react";
import type { ConventionStatus } from "@devdigest/shared";

const EDGE: Record<ConventionStatus, string> = {
  accepted: "var(--ok)",
  rejected: "var(--crit)",
  pending: "var(--border-strong)",
};

/** Co-located styles for ConventionCard. */
export const s = {
  card: (status: ConventionStatus): CSSProperties => ({
    display: "flex",
    gap: 20,
    padding: "18px 22px",
    background: "var(--bg-surface)",
    border: "1px solid var(--border)",
    borderLeft: `3px solid ${EDGE[status]}`,
    borderRadius: 12,
    opacity: status === "rejected" ? 0.7 : 1,
  }),
  main: { flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 12 } satisfies CSSProperties,
  ruleRow: { display: "flex", alignItems: "flex-start", gap: 8 } satisfies CSSProperties,
  rule: (rejected: boolean): CSSProperties => ({
    flex: 1,
    fontSize: 16,
    fontWeight: 600,
    fontStyle: "italic",
    color: "var(--text-primary)",
    textDecoration: rejected ? "line-through" : "none",
    margin: 0,
  }),
  editRow: { display: "flex", flexDirection: "column", gap: 8 } satisfies CSSProperties,
  editActions: { display: "flex", gap: 8 } satisfies CSSProperties,
  evidence: {
    border: "1px solid var(--border)",
    borderRadius: 8,
    overflow: "hidden",
    background: "var(--code-bg)",
  } satisfies CSSProperties,
  evidenceBar: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    padding: "6px 8px 6px 14px",
    borderBottom: "1px solid var(--border)",
    fontSize: 13,
    color: "var(--text-secondary)",
  } satisfies CSSProperties,
  snippet: {
    margin: 0,
    padding: "12px 16px",
    fontSize: 13,
    lineHeight: 1.6,
    overflowX: "auto",
    whiteSpace: "pre",
    color: "var(--text-primary)",
  } satisfies CSSProperties,
  confidence: { display: "flex", alignItems: "center", gap: 12, fontSize: 13, color: "var(--text-muted)" } satisfies CSSProperties,
  bar: { width: 140 } satisfies CSSProperties,
  side: { width: 220, flexShrink: 0, display: "flex", flexDirection: "column", gap: 8 } satisfies CSSProperties,
} as const;
