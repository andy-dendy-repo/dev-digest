/* RelativeTime — "4 minutes ago" for an ISO timestamp, refreshed each minute.
   Shows "—" for a missing or unparseable value. */
"use client";

import React from "react";
import { useFormatter, useNow, useTranslations } from "next-intl";
import { clampNow } from "@/lib/relative-time";

export function RelativeTime({ iso }: { iso: string | null | undefined }) {
  const t = useTranslations("common");
  const format = useFormatter();
  // Explicit `now` keeps the label stable across renders; clampNow avoids "in 40 seconds".
  const now = useNow({ updateInterval: 60_000 });
  const at = iso ? Date.parse(iso) : Number.NaN;
  if (Number.isNaN(at)) return <span>{t("format.none")}</span>;
  const date = new Date(at);
  return (
    <time dateTime={date.toISOString()} title={date.toLocaleString()}>
      {format.relativeTime(date, clampNow(date.toISOString(), now))}
    </time>
  );
}
