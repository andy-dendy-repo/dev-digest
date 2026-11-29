/* IntentCard — what this PR is for (M3): intent, scope, confidence, provenance. */
"use client";

import React from "react";
import Link from "next/link";
import { useFormatter, useNow, useTranslations } from "next-intl";
import { Badge, Button, Icon, SectionLabel, Skeleton } from "@devdigest/ui";
import type { IntentFailureReason, PrIntentRecord } from "@devdigest/shared";
import { usePrIntent, useRederiveIntent } from "@/lib/hooks/intent";
import { usePrContext } from "../pr-context";
import { IntentSources } from "./IntentSources";
import { CONFIDENCE_COLOR } from "../intent-confidence";
import { clampNow } from "@/lib/relative-time";
import { intentViewState, isTitleOnly } from "./helpers";
import { s } from "./styles";

const SETTINGS_HREF = "/settings/api-keys";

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
          {items.map((item) => (
            <li key={item} style={s.item}>
              <I size={14} style={{ color, flexShrink: 0, marginTop: 3 }} aria-hidden />
              <span>{item}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function FailureMessage({ reason }: { reason: IntentFailureReason }) {
  const t = useTranslations("prReview");
  if (reason === "no_provider_key") {
    return (
      <p style={s.error} role="alert">
        {t.rich("intent.failed.no_provider_key", {
          settings: (chunks) => (
            <Link href={SETTINGS_HREF} style={s.link}>
              {chunks}
            </Link>
          ),
        })}
      </p>
    );
  }
  return (
    <p style={s.error} role="alert">
      {t(`intent.failed.${reason}`)}
    </p>
  );
}

function ReadyBody({ record, prBody }: { record: PrIntentRecord; prBody: string | null | undefined }) {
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

export function IntentCard({ prBody }: { prBody: string | null | undefined }) {
  const t = useTranslations("prReview");
  const { prId } = usePrContext();
  const { data } = usePrIntent(prId);
  const rederive = useRederiveIntent(prId);
  const view = intentViewState(data);
  const busy = rederive.isPending || view.state === "deriving";

  const rederiveButton = (
    <Button kind="secondary" size="sm" icon="RefreshCw" loading={busy} disabled={busy} onClick={() => rederive.mutate()}>
      {t("intent.rederive")}
    </Button>
  );

  return (
    <section style={s.card} aria-label={t("intent.title")}>
      <SectionLabel icon="Target" right={view.state === "ready" ? rederiveButton : undefined}>
        {t("intent.title")}
      </SectionLabel>

      {(view.state === "loading" || view.state === "deriving") && (
        <div style={s.skeletonStack} role="status" aria-label={t("intent.deriving")}>
          <Skeleton width="70%" height={16} />
          <Skeleton width="100%" height={12} />
          <Skeleton width="85%" height={12} />
        </div>
      )}

      {view.state === "none" && (
        <div style={s.headRow}>
          <span style={s.muted}>{t("intent.none")}</span>
          {rederiveButton}
        </div>
      )}

      {view.state === "failed" && (
        <>
          <FailureMessage reason={view.reason} />
          {rederiveButton}
        </>
      )}

      {view.state === "stale" && (
        <div style={s.banner}>
          <span>{t("intent.stale")}</span>
          {rederiveButton}
        </div>
      )}

      {(view.state === "ready" || view.state === "stale") && <ReadyBody record={view.record} prBody={prBody} />}
    </section>
  );
}
