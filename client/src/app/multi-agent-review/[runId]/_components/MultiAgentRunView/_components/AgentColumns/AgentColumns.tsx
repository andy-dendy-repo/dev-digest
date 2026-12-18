/* AgentColumns — the Columns view: one card per child run, sharing the row width equally
   (min width per card, horizontal scroll beyond that). Done columns list compact finding cards; running, failed and
   cancelled columns show ColumnStatus instead. */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { CircularScore, Icon, SeverityBadge, type LogLine, type Severity } from "@devdigest/ui";
import type { AgentColumn } from "@devdigest/shared";
import { useFormat } from "@/lib/use-format";
import { ColumnStatus } from "../ColumnStatus";
import { sortFindings } from "../../helpers";
import { s } from "./styles";

const SCORE_SIZE = 38;

export function AgentColumns({
  columns,
  startedAt,
  logs,
  onOpenTrace,
}: {
  columns: readonly AgentColumn[];
  startedAt: string;
  /** Live log lines by run id; a run without an entry has no open stream. */
  logs: Readonly<Record<string, LogLine[]>>;
  onOpenTrace: (runId: string) => void;
}) {
  const t = useTranslations("runs");
  const fmt = useFormat();

  return (
    <div style={s.row(columns.length)} role="list" aria-label={t("multiAgent.results.columnsLabel")}>
      {columns.map((c) => {
        const name = c.agent_name ?? t("multiAgent.unknownAgent");
        return (
          <section key={c.run_id} role="listitem" aria-label={name} style={s.column}>
            <div style={s.head}>
              <div style={s.headMain}>
                <div style={s.name}>{name}</div>
                <div className="mono" style={s.stats}>
                  {c.duration_ms == null ? "—" : fmt.seconds(c.duration_ms)} · {fmt.cost(c.cost_usd)}
                </div>
              </div>
              {c.score != null && <CircularScore score={c.score} size={SCORE_SIZE} />}
            </div>
            <div style={s.body}>
              {c.status === "done" ? (
                c.findings.length === 0 ? (
                  <div style={s.empty}>{t("column.noFindings")}</div>
                ) : (
                  sortFindings(c.findings).map((f) => (
                    <div key={f.id} style={s.finding(f.severity)}>
                      <SeverityBadge severity={f.severity as Severity} compact />
                      <span style={s.srOnly}>{t(`severity.${f.severity.toLowerCase()}`)}</span>
                      <div style={s.findingMain}>
                        <div style={s.findingTitle}>{f.title}</div>
                        <div className="mono" style={s.findingFile}>
                          {f.file}:{f.start_line}
                        </div>
                      </div>
                    </div>
                  ))
                )
              ) : (
                <ColumnStatus column={c} startedAt={startedAt} log={logs[c.run_id] ?? null} />
              )}
            </div>
            <div style={s.foot}>
              <button type="button" style={s.trace} onClick={() => onOpenTrace(c.run_id)}>
                <Icon.Activity size={12} />
                {t("viewTrace")}
              </button>
              <span>{t("column.findingsCount", { count: c.status === "done" ? c.findings.length : 0 })}</span>
            </div>
          </section>
        );
      })}
    </div>
  );
}
