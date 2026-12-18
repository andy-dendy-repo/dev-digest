import type { CSSProperties } from "react";

export const s = {
  error: { fontSize: 12, color: "var(--crit)", alignSelf: "center" } satisfies CSSProperties,
} as const;
