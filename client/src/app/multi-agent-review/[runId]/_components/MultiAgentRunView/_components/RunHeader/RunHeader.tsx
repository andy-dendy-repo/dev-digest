/* RunHeader — title, selected-agent count, PR line, parallel totals, the
   "Configure run" link and the Columns | Tabs switch. */
"use client";

import React from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { Chip, Icon } from "@devdigest/ui";
import type { MultiAgentRun } from "@devdigest/shared";
import { useFormat } from "@/lib/use-format";
import { VIEWS, type RunView } from "../../constants";
import { configureHref } from "../../helpers";
import { s } from "./styles";

export function RunHeader({
  run,
  view,
  onViewChange,
}: {
  run: MultiAgentRun;
  view: RunView;
  onViewChange: (view: RunView) => void;
}) {
  const t = useTranslations("runs");
  const fmt = useFormat();

  return (
    <header style={s.wrap}>
      <div style={s.top}>
        <Link href={configureHref(run)} style={s.configure}>
          <Icon.Settings size={13} />
          {t("multiAgent.configureRun")}
        </Link>
        <h1 style={s.title}>{t("page.title")}</h1>
        <span style={s.selected}>{t("multiAgent.selectedAgents", { count: run.agent_count })}</span>
        <div style={s.switch} role="group" aria-label={t("multiAgent.results.viewSwitch")}>
          {VIEWS.map((v) => (
            <Chip key={v} active={view === v} onClick={() => onViewChange(v)}>
              {t(`multiAgent.results.${v}`)}
            </Chip>
          ))}
        </div>
      </div>
      <div style={s.bottom}>
        <div style={s.pr}>
          <span className="mono" style={s.prNumber}>
            #{run.pr_number}
          </span>
          {run.pr_title}
        </div>
        <div className="mono" style={s.totals}>
          {t("page.meta", {
            count: run.agent_count,
            duration: run.total_duration_ms == null ? "—" : fmt.seconds(run.total_duration_ms),
            cost: fmt.cost(run.total_cost_usd),
          })}
        </div>
      </div>
    </header>
  );
}
