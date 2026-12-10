/* BlastRadiusCard — what this PR can break: changed symbols, their callers, and the endpoints/crons behind them. */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Button, Icon, SectionLabel, Skeleton, type IconName } from "@devdigest/ui";
import { usePrBlast } from "@/lib/hooks/blast";
import { usePrContext } from "../pr-context";
import { BlastGraph } from "./_components/BlastGraph";
import { BlastTree } from "./_components/BlastTree";
import { DegradedNotice } from "./_components/DegradedNotice";
import { PriorPrs } from "./_components/PriorPrs";
import { ViewToggle, type BlastView } from "./ViewToggle";
import { blastCounts, linkSha, type BlastCounts } from "./helpers";
import { s } from "./styles";

const STATS = [
  { key: "symbols", icon: "Code" },
  { key: "callers", icon: "CornerDownRight" },
  { key: "endpoints", icon: "Globe" },
  { key: "crons", icon: "Clock" },
] as const satisfies readonly { key: keyof BlastCounts; icon: IconName }[];

/** `flush`: sits in a grid row that supplies the spacing, so no bottom margin. */
export function BlastRadiusCard({ flush }: { flush?: boolean } = {}) {
  const t = useTranslations("blast");
  const { prId, repoId, repoFullName, headSha } = usePrContext();
  const { data, isError, refetch } = usePrBlast(prId);
  const [view, setView] = React.useState<BlastView>("tree");
  // A failed first load has no data; a failed background refetch keeps showing the last response.
  const loadFailed = isError && !data;
  const counts = data ? blastCounts(data) : null;

  return (
    <section style={flush ? s.cardFlush : s.card} aria-label={t("title")}>
      <SectionLabel icon="Workflow">{t("title")}</SectionLabel>

      {loadFailed && (
        <div style={s.headRow}>
          <p style={s.error} role="alert">
            {t("loadFailed")}
          </p>
          <Button kind="secondary" size="sm" icon="RefreshCw" onClick={() => void refetch()}>
            {t("retry")}
          </Button>
        </div>
      )}

      {!loadFailed && !data && (
        <div style={s.skeletonStack} role="status" aria-label={t("title")}>
          <Skeleton width="50%" height={16} />
          <Skeleton width="100%" height={34} />
          <Skeleton width="100%" height={34} />
        </div>
      )}

      {data && counts && (
        <>
          <div style={s.summaryRow}>
            <ul style={s.stats} aria-label={t("summaryAria")}>
              {STATS.map(({ key, icon }) => {
                const StatIcon = Icon[icon];
                return (
                  <li key={key} style={s.stat}>
                    <StatIcon size={14} style={s.statIcon} aria-hidden />
                    {t(`stat.${key}`, { count: counts[key] })}
                  </li>
                );
              })}
            </ul>
            {data.downstream.length > 0 && <ViewToggle value={view} onChange={setView} />}
          </div>

          {data.degraded && <DegradedNotice repoId={repoId} reason={data.reason} onRefresh={() => void refetch()} />}

          {data.downstream.length === 0 ? (
            <p style={s.muted}>{t("noDownstream", { count: data.changed_symbols.length })}</p>
          ) : view === "tree" ? (
            <BlastTree data={data} repoFullName={repoFullName} sha={linkSha(data, headSha)} />
          ) : (
            <BlastGraph downstream={data.downstream} />
          )}
        </>
      )}

      <PriorPrs prId={prId} repoFullName={repoFullName} />
    </section>
  );
}
