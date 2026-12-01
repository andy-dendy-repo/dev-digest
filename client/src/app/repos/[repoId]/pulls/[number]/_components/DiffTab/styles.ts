import type { CSSProperties } from "react";

export const s = {
  toolbar: { display: "flex", alignItems: "center", gap: 10 } satisfies CSSProperties,
  orderGroup: { display: "inline-flex", gap: 6 } satisfies CSSProperties,
  note: {
    margin: "0 0 10px",
    fontSize: 13,
    color: "var(--text-muted)",
  } satisfies CSSProperties,
  groups: { display: "flex", flexDirection: "column", gap: 14 } satisfies CSSProperties,
};
