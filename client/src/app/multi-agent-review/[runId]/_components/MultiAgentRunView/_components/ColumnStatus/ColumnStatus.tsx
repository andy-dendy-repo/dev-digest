/* ColumnStatus — what a column or tab shows instead of findings while its run is
   running (elapsed time + live log when a stream is open) or failed / cancelled
   (status and the run's error text). */
"use client";

import React from "react";
import { useNow, useTranslations } from "next-intl";
import { LiveLogStream, type LogLine } from "@devdigest/ui";
import type { AgentColumn } from "@devdigest/shared";
import { clampNow } from "@/lib/relative-time";
import { useFormat } from "@/lib/use-format";
import { LOG_HEIGHT } from "../../constants";
import { s } from "./styles";

const TICK_MS = 1000;

export function ColumnStatus({
  column,
  startedAt,
  log,
}: {
  column: Pick<AgentColumn, "status" | "error">;
  /** ISO time the run started (the multi-agent run's start). */
  startedAt: string;
  /** Live log lines; null when no stream is open for this run. */
  log: LogLine[] | null;
}) {
  const t = useTranslations("runs.multiAgent.results");
  const fmt = useFormat();
  const now = useNow({ updateInterval: TICK_MS });

  if (column.status === "running") {
    const elapsed = Math.max(0, clampNow(startedAt, now).getTime() - Date.parse(startedAt));
    return (
      <div style={s.wrap} role="status">
        <div style={s.running}>{t("elapsed", { time: fmt.seconds(elapsed) })}</div>
        {log && <LiveLogStream log={log} running height={LOG_HEIGHT} />}
      </div>
    );
  }

  if (column.status === "failed" || column.status === "cancelled") {
    return (
      <div style={s.wrap}>
        <div style={s.failed(column.status === "cancelled")}>{t(`status.${column.status}`)}</div>
        <div style={s.error}>{column.error ?? t("noError")}</div>
      </div>
    );
  }

  return null;
}
