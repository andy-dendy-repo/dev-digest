/* AgentPickerPanel — the "Pick agents to run" popover of the Run Review button:
   one checkbox row per agent with its estimated time, Clear, the primary run
   button and a link to the Agents page. Selection state lives in the parent. */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Button, Checkbox, Icon } from "@devdigest/ui";
import type { Agent, AgentEstimate } from "@devdigest/shared";
import { useFormat } from "@/lib/use-format";
import { runMode } from "./helpers";
import { s } from "./styles";

export function AgentPickerPanel({
  agents,
  estimates,
  checked,
  pending,
  warnMerged,
  onToggle,
  onClear,
  onRun,
  onConfigure,
}: {
  agents: readonly Agent[];
  estimates: readonly AgentEstimate[];
  checked: readonly string[];
  pending: boolean;
  warnMerged: boolean;
  onToggle: (agentId: string, on: boolean) => void;
  onClear: () => void;
  onRun: () => void;
  onConfigure: () => void;
}) {
  const t = useTranslations("runs.multiAgent.picker");
  const tPr = useTranslations("prReview");
  const fmt = useFormat();
  const mode = runMode(checked.length);
  const estimateOf = (agentId: string) => estimates.find((e) => e.agent_id === agentId);

  return (
    <div style={s.panel} role="dialog" aria-label={t("title")}>
      <div style={s.head}>
        <span style={s.title}>{t("title")}</span>
        <button type="button" style={s.clear} onClick={onClear}>
          {t("clear")}
        </button>
      </div>
      {warnMerged && (
        <div style={s.warning}>
          <Icon.AlertTriangle size={13} />
          {tPr("runReview.mergedWarning")}
        </div>
      )}
      {agents.length === 0 ? (
        <div style={s.empty}>{tPr("runReview.noAgents")}</div>
      ) : (
        <div style={s.list}>
          {agents.map((a) => {
            const ms = estimateOf(a.id)?.avg_duration_ms;
            return (
              <div key={a.id} style={s.row}>
                <Checkbox
                  checked={checked.includes(a.id)}
                  onChange={(on) => onToggle(a.id, on)}
                  label={
                    <span style={s.rowName}>
                      <Icon.Cpu size={14} style={s.rowIcon} />
                      {a.name}
                    </span>
                  }
                />
                <span style={s.estimate}>{ms == null ? t("estimateNone") : fmt.seconds(ms)}</span>
              </div>
            );
          })}
        </div>
      )}
      <div style={s.footer}>
        <Button
          kind="primary"
          size="md"
          full
          icon="Users"
          disabled={mode === "none" || pending}
          loading={pending}
          onClick={onRun}
        >
          {mode === "multi" ? t("runMany", { count: checked.length }) : t("runOne")}
        </Button>
      </div>
      <button type="button" style={s.link} onClick={onConfigure}>
        <Icon.Settings size={14} />
        {tPr("runReview.configureAgents")}
      </button>
    </div>
  );
}
