import type { CSSProperties } from "react";

export const s = {
  loading: { display: "flex", flexDirection: "column", gap: 14, padding: "24px 32px" } satisfies CSSProperties,
  page: { padding: "20px 24px 44px" } satisfies CSSProperties,
  notFound: { display: "flex", flexDirection: "column", alignItems: "center", gap: 12, padding: 48 } satisfies CSSProperties,
  link: { color: "var(--accent-text)", fontSize: 13 } satisfies CSSProperties,
} as const;
