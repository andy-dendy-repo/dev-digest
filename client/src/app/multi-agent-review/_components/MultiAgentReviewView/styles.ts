import type { CSSProperties } from "react";

export const s = {
  loading: { display: "flex", flexDirection: "column", gap: 12, padding: "24px 32px" } satisfies CSSProperties,
  narrow: { padding: "24px 32px 44px", maxWidth: 820, margin: "0 auto" } satisfies CSSProperties,
} as const;
