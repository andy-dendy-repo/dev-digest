/* CI Runs — /ci-runs. Lists the workspace's newest CI runs (GET /ci/runs) and ingests
   fresh results from GitHub on Refresh (POST /ci/runs/refresh). */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Button, EmptyState, ErrorState, Skeleton } from "@devdigest/ui";
import type { CiRun } from "@devdigest/shared";
import { AppShell } from "@/components/app-shell";
import { CiVerdict } from "@/components/ci-verdict";
import { GithubLink } from "@/components/github-link";
import { RelativeTime } from "@/components/relative-time";
import { ApiError } from "@/lib/api";
import { useCiRuns, useRefreshCiRuns } from "@/lib/hooks/ci";
import { useFormat } from "@/lib/use-format";
import { COLUMN_KEYS, SKELETON_ROWS } from "./constants";
import { RefreshSummary } from "./RefreshSummary";
import { s } from "./styles";

function RunRow({ run }: { run: CiRun }) {
  const t = useTranslations("ci");
  const fmt = useFormat();
  const none = t("runs.none");
  const hasCounts = run.critical != null || run.warning != null || run.suggestion != null;
  return (
    <div style={s.row}>
      <div className="mono" style={s.cell}>
        {run.repo ?? none}
      </div>
      <div style={s.cell}>
        <GithubLink href={run.pr_url} style={s.link}>
          {run.pr_number != null ? `#${run.pr_number}` : none}
        </GithubLink>
      </div>
      <div style={s.cell}>{run.agent ?? <span style={s.muted}>{t("runs.deletedAgent")}</span>}</div>
      <div style={s.cell}>
        <CiVerdict verdict={run.verdict} />
      </div>
      <div className="mono" style={s.cell}>
        {hasCounts
          ? t("runs.findingsCell", {
              critical: run.critical ?? 0,
              warning: run.warning ?? 0,
              suggestion: run.suggestion ?? 0,
            })
          : none}
      </div>
      <div className="mono" style={s.cell}>
        {fmt.cost(run.cost_usd)}
      </div>
      <div className="mono" style={s.cell}>
        {run.duration_ms != null ? fmt.seconds(run.duration_ms) : none}
      </div>
      <div style={{ ...s.cell, ...s.muted }}>
        <RelativeTime iso={run.ran_at} />
      </div>
      <div style={s.cell}>
        <GithubLink href={run.github_url} style={s.link}>
          {t("github.viewJob")}
        </GithubLink>
      </div>
    </div>
  );
}

export function CiRunsView() {
  const t = useTranslations("ci");
  const { data: runs, isLoading, isError, error, refetch } = useCiRuns();
  const refresh = useRefreshCiRuns();
  const crumb = [{ label: t("runs.title") }];
  const runRefresh = () => refresh.mutate(undefined);

  return (
    <AppShell crumb={crumb}>
      <div style={s.pageHeader}>
        <div>
          <h1 style={s.pageTitle}>{t("runs.title")}</h1>
          <p style={s.pageSubtitle}>{t("runs.subtitle")}</p>
        </div>
        <div style={s.headerActions}>
          <Button kind="secondary" icon="RefreshCw" onClick={runRefresh} disabled={refresh.isPending}>
            {refresh.isPending ? t("runs.refreshing") : t("runs.refresh")}
          </Button>
        </div>
      </div>

      {refresh.data && <RefreshSummary result={refresh.data} />}
      {refresh.isError && (
        <div style={s.summary} role="alert">
          <ErrorState
            title={t("runs.refreshErrorTitle")}
            body={refresh.error instanceof ApiError ? refresh.error.message : t("runs.refreshErrorBody")}
            onRetry={runRefresh}
          />
        </div>
      )}

      <div style={s.tableCard}>
        <div style={s.headRow}>
          {COLUMN_KEYS.map((key) => (
            <div key={key}>{t(`runs.columns.${key}`)}</div>
          ))}
        </div>
        {isLoading ? (
          <div style={s.loadingStack} aria-busy="true">
            {Array.from({ length: SKELETON_ROWS }).map((_, i) => (
              <Skeleton key={i} height={28} />
            ))}
          </div>
        ) : isError ? (
          <ErrorState
            title={t("runs.errorTitle")}
            body={error instanceof ApiError ? error.message : t("runs.errorBody")}
            onRetry={() => refetch()}
          />
        ) : !runs || runs.length === 0 ? (
          <EmptyState icon="Workflow" title={t("runs.emptyTitle")} body={t("runs.emptyBody")} />
        ) : (
          runs.map((run) => <RunRow key={run.id} run={run} />)
        )}
      </div>
    </AppShell>
  );
}
