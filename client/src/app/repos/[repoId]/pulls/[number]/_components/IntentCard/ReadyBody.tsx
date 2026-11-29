"use client";

import React from "react";
import { useFormatter, useNow, useTranslations } from "next-intl";
import { Badge, Icon } from "@devdigest/ui";
import type { PrIntentRecord } from "@devdigest/shared";
import { usePrContext } from "../pr-context";
import { CONFIDENCE_COLOR } from "../intent-confidence";
import { clampNow } from "@/lib/relative-time";
import { IntentSources } from "./IntentSources";
import { isTitleOnly } from "./helpers";
import { s } from "./styles";

function ScopeList({ label, color, icon, items }: { label: string; color: string; icon: "Check" | "X"; items: string[] }) {
  const t = useTranslations("prReview");
  const I = Icon[icon];
  return (
    <div>
      <div style={s.colLabel(color)}>{label}</div>
      {items.length === 0 ? (
        <span style={s.muted}>{t("intent.noneStated")}</span>
      ) : (
        <ul style={s.list}>
          {items.map((item, i) => (
            // Static per render and the LLM may repeat a line, so the index disambiguates.
            <li key={`${i}-${item}`} style={s.item}>
              <I size={14} style={s.scopeIcon(color)} aria-hidden />
              <span>{item}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function ReadyBody({ record, prBody }: { record: PrIntentRecord; prBody: string | null | undefined }) {
  const t = useTranslations("prReview");
  const format = useFormatter();
  // Explicit `now` keeps "derived 5 minutes ago" stable across renders.
  const now = useNow({ updateInterval: 60_000 });
  const { repoFullName, headSha } = usePrContext();
  const c = CONFIDENCE_COLOR[record.confidence];
  return (
    <>
      <div style={s.headRow}>
        <Badge color={c.color} bg={c.bg}>
          {t(`intent.confidence.${record.confidence}`)}
        </Badge>
      </div>
      <blockquote style={s.quote}>{record.intent}</blockquote>
      <div style={s.columns}>
        <ScopeList label={t("intent.inScope")} color="var(--ok)" icon="Check" items={record.in_scope} />
        <ScopeList label={t("intent.outOfScope")} color="var(--text-muted)" icon="X" items={record.out_of_scope} />
      </div>
      {isTitleOnly(prBody, record) && <p style={s.note}>{t("intent.titleOnly")}</p>}
      <IntentSources
        sources={record.sources}
        missing={record.missing_context}
        repoFullName={repoFullName}
        headSha={record.head_sha || headSha}
      />
      <div style={s.footer}>
        <span>
          {t("intent.derived", {
            model: record.model,
            when: format.relativeTime(new Date(record.derived_at), clampNow(record.derived_at, now)),
          })}
        </span>
      </div>
    </>
  );
}
