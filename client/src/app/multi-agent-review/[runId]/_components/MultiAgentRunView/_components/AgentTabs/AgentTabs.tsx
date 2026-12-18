/* AgentTabs — the Tabs view: one tab per child run; the selected run shows a
   summary card and its findings as expandable FindingCards with Accept, Dismiss,
   Learn and Turn into eval case. Running / failed / cancelled runs show
   ColumnStatus instead of findings. */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { CircularScore, type LogLine } from "@devdigest/ui";
import type { AgentColumn, FindingActionKind } from "@devdigest/shared";
import { FindingCard } from "@/components/finding-card";
import { useFormat } from "@/lib/use-format";
import { ColumnStatus } from "../ColumnStatus";
import { FindingCaptureActions, useFindingCapture } from "../FindingCaptureActions";
import { sortFindings } from "../../helpers";
import { s } from "./styles";

const SCORE_SIZE = 46;

export function AgentTabs({
  columns,
  startedAt,
  logs,
  actionPending,
  onAction,
  onOpenTrace,
}: {
  columns: readonly AgentColumn[];
  startedAt: string;
  logs: Readonly<Record<string, LogLine[]>>;
  actionPending: boolean;
  onAction: (findingId: string, action: FindingActionKind) => void;
  onOpenTrace: (runId: string) => void;
}) {
  const t = useTranslations("runs");
  const fmt = useFormat();
  const capture = useFindingCapture();
  const [selectedRunId, setSelectedRunId] = React.useState<string | null>(null);

  const selected = columns.find((c) => c.run_id === selectedRunId) ?? columns[0];
  if (!selected) return null;
  const nameOf = (c: AgentColumn) => c.agent_name ?? t("multiAgent.unknownAgent");

  return (
    <div>
      <div role="tablist" aria-label={t("multiAgent.results.tabsLabel")} style={s.tablist}>
        {columns.map((c) => (
          <button
            key={c.run_id}
            type="button"
            role="tab"
            id={`mar-tab-${c.run_id}`}
            aria-selected={c.run_id === selected.run_id}
            aria-controls="mar-tabpanel"
            style={s.tab(c.run_id === selected.run_id)}
            onClick={() => setSelectedRunId(c.run_id)}
          >
            {nameOf(c)}
            {c.score != null && <span style={s.tabScore(c.score)}>{c.score}</span>}
          </button>
        ))}
      </div>

      <div role="tabpanel" id="mar-tabpanel" aria-labelledby={`mar-tab-${selected.run_id}`} style={s.panel}>
        <div style={s.summary}>
          {selected.score != null && <CircularScore score={selected.score} size={SCORE_SIZE} />}
          <div style={s.summaryMain}>
            <div style={s.summaryName}>{nameOf(selected)}</div>
            <div style={s.summaryText}>{selected.summary ?? t("tabs.noSummary")}</div>
          </div>
          <div style={s.summaryAside}>
            <button type="button" style={s.trace} onClick={() => onOpenTrace(selected.run_id)}>
              {t("viewTrace")}
            </button>
            <span className="mono">
              {selected.duration_ms == null ? "—" : fmt.seconds(selected.duration_ms)} · {fmt.cost(selected.cost_usd)}
            </span>
          </div>
        </div>

        {selected.status !== "done" ? (
          <ColumnStatus column={selected} startedAt={startedAt} log={logs[selected.run_id] ?? null} />
        ) : selected.findings.length === 0 ? (
          <div style={s.empty}>{t("column.noFindings")}</div>
        ) : (
          sortFindings(selected.findings).map((f) => (
            <FindingCard
              key={f.id}
              f={f}
              pending={actionPending}
              onAction={(action) => onAction(f.id, action)}
              extraActions={
                <FindingCaptureActions
                  state={capture.stateOf(f.id)}
                  learnPending={capture.learnPending(f.id)}
                  evalPending={capture.evalPending(f.id)}
                  onLearn={() => capture.learn(f.id)}
                  onEvalCase={() => capture.evalCase(f.id)}
                />
              }
            />
          ))
        )}
      </div>
    </div>
  );
}
