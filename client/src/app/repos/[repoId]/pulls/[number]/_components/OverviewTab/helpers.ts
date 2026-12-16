import type { PrBriefResponse } from "@devdigest/shared";

/**
 * How the Overview lays out the cards around the brief:
 * - `generating`: skeleton banner, Risk areas and Review focus (with or without a previous brief);
 * - `brief`: a stored brief (ready or stale) — Intent and Blast share a row, Review focus below;
 * - `plain`: no brief to show — the stacked Intent and Blast cards.
 */
export type OverviewLayout = "generating" | "brief" | "plain";

export function overviewLayout(data: PrBriefResponse | undefined, postPending: boolean): OverviewLayout {
  if (postPending || data?.status === "generating") return "generating";
  return data?.brief ? "brief" : "plain";
}
