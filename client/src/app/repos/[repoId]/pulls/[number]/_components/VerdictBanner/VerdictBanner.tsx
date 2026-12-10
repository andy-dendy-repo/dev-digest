/* VerdictBanner — ported from findings.jsx.
   request_changes / approve / comment + summary + finding/blocker counts + score. */
"use client";

import React, { type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { Icon, Badge, CircularScore } from "@devdigest/ui";
import type { Verdict } from "@devdigest/shared";
import { RunCostBadge } from "@/components/run-cost-badge";
import { VERDICT_META } from "./constants";
import { s } from "./styles";

export function VerdictBanner({
  verdict,
  summary,
  score,
  findingsCount,
  blockers,
  agentName,
  cost,
  scopeFiltered,
  aside,
  children,
}: {
  /** `null` = no review yet: only the summary (and the slots) are shown. */
  verdict: Verdict | null;
  summary: string | null;
  score: number | null;
  findingsCount: number;
  blockers: number;
  agentName?: string | null;
  /** Cost/tokens of the run behind this review; omitted → no cost shown. */
  cost?: { costUsd: number | null; tokensIn: number | null; tokensOut: number | null };
  /** Out-of-scope comments the scope filter dropped in this run; hidden when 0 or null. */
  scopeFiltered?: number | null;
  /** Extra items in the right-hand column, under the score ring (a flex column: `order` places them). */
  aside?: ReactNode;
  /** Rendered below the summary. */
  children?: ReactNode;
}) {
  const t = useTranslations("prReview");
  const m = verdict ? (VERDICT_META[verdict] ?? VERDICT_META.comment) : null;
  const VIcon = m ? Icon[m.icon] : null;
  return (
    <div style={s.wrap}>
      {m && VIcon && (
        <div style={s.iconBox(m.bg, m.c)}>
          <VIcon size={22} />
        </div>
      )}
      <div style={s.main}>
        {m && (
          <div style={s.titleRow}>
            <span style={s.label(m.c)}>{t(`verdict.${m.labelKey}`)}</span>
            <Badge color="var(--text-secondary)">
              {t("verdict.findingsCount", { count: findingsCount })}
              {blockers > 0 ? t("verdict.blockers", { count: blockers }) : ""}
            </Badge>
            {agentName && (
              <Badge color="var(--accent-text)" bg="var(--accent-bg)" icon="Cpu">
                {agentName}
              </Badge>
            )}
            {scopeFiltered != null && scopeFiltered > 0 && (
              <Badge color="var(--warn)" bg="var(--warn-bg)" icon="Filter">
                {t("verdict.scopeFiltered", { count: scopeFiltered })}
              </Badge>
            )}
            {cost && (
              <RunCostBadge
                costUsd={cost.costUsd}
                tokensIn={cost.tokensIn}
                tokensOut={cost.tokensOut}
                variant="split"
              />
            )}
          </div>
        )}
        {summary && <p style={m ? s.summary : s.summaryOnly}>{summary}</p>}
        {children}
      </div>
      {((m && score != null) || aside) && (
        <div style={s.scoreCol}>
          {m && score != null && (
            <>
              <CircularScore score={score} size={52} stroke={5} />
              <span style={s.scoreLabel}>{t("verdict.prScore")}</span>
            </>
          )}
          {aside}
        </div>
      )}
    </div>
  );
}
