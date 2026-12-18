/* Results page of one multi-agent run — /multi-agent-review/:runId. Header,
   Columns | Tabs views over the child runs, and the "Where agents disagree"
   section. The run is re-read every 3 s while any agent is still running. */
"use client";

import React from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { ErrorState, Skeleton, type LogLine } from "@devdigest/ui";
import type { FindingActionKind } from "@devdigest/shared";
import { AppShell } from "@/components/app-shell";
import { RunTraceDrawer } from "@/components/run-trace-drawer";
import { ApiError } from "@/lib/api";
import { useMultiAgentRun } from "@/lib/hooks/multi-agent";
import { useFindingAction, useRunEvents } from "@/lib/hooks/reviews";
import { eventsToLog } from "@/lib/run-log";
import { AgentColumns } from "./_components/AgentColumns";
import { AgentTabs } from "./_components/AgentTabs";
import { DisagreementsSection } from "./_components/DisagreementsSection";
import { RunHeader } from "./_components/RunHeader";
import { LIVE_LOG_LIMIT } from "./constants";
import { liveLogRunIds } from "./helpers";
import { useRunViewParams } from "./useRunViewParams";
import { s } from "./styles";

const LOADING_BLOCKS = 3;

export function MultiAgentRunView({ runId }: { runId: string }) {
  const t = useTranslations("runs");
  const run = useMultiAgentRun(runId);
  const params = useRunViewParams();
  const findingAction = useFindingAction();

  const data = run.data;
  const columns = data?.columns ?? [];
  const liveIds = liveLogRunIds(columns, LIVE_LOG_LIMIT);
  const { events } = useRunEvents(liveIds);
  const logs: Record<string, LogLine[]> = Object.fromEntries(
    liveIds.map((id) => [id, eventsToLog(events.filter((e) => e.runId === id))]),
  );

  const crumb = [
    { label: t("page.crumb"), href: "/multi-agent-review" },
    ...(data ? [{ label: `#${data.pr_number}`, mono: true }] : []),
  ];

  if (run.isPending) {
    return (
      <AppShell crumb={crumb}>
        <div style={s.loading} aria-busy="true">
          <Skeleton height={28} width={420} />
          <Skeleton height={16} width={300} />
          {Array.from({ length: LOADING_BLOCKS }, (_, i) => (
            <Skeleton key={i} height={120} />
          ))}
        </div>
      </AppShell>
    );
  }

  if (run.isError || !data) {
    if (run.error instanceof ApiError && run.error.status === 404) {
      return (
        <AppShell crumb={crumb}>
          <div style={s.notFound}>
            <h1>{t("multiAgent.results.notFoundTitle")}</h1>
            <p>{t("multiAgent.results.notFoundBody")}</p>
            <Link href="/multi-agent-review" style={s.link}>
              {t("multiAgent.results.backToList")}
            </Link>
          </div>
        </AppShell>
      );
    }
    return (
      <AppShell crumb={crumb}>
        <ErrorState
          fullScreen
          title={t("multiAgent.results.loadErrorTitle")}
          body={run.error instanceof ApiError ? run.error.message : undefined}
          onRetry={() => void run.refetch()}
        />
      </AppShell>
    );
  }

  const traceColumn = columns.find((c) => c.run_id === params.traceRunId);

  const onAction = (findingId: string, action: FindingActionKind) =>
    findingAction.mutate({ findingId, action, prId: data.pr_id }, { onSuccess: () => void run.refetch() });

  return (
    <AppShell crumb={crumb}>
      <div style={s.page}>
        <RunHeader run={data} view={params.view} onViewChange={params.setView} />
        {params.view === "tabs" ? (
          <AgentTabs
            columns={columns}
            startedAt={data.ran_at}
            logs={logs}
            actionPending={findingAction.isPending}
            onAction={onAction}
            onOpenTrace={params.openTrace}
          />
        ) : (
          <AgentColumns columns={columns} startedAt={data.ran_at} logs={logs} onOpenTrace={params.openTrace} />
        )}
        <DisagreementsSection groups={data.groups} columns={columns} />
      </div>

      {traceColumn && (
        <RunTraceDrawer
          key={traceColumn.run_id}
          runId={traceColumn.run_id}
          running={traceColumn.status === "running"}
          prNumber={data.pr_number}
          findings={traceColumn.findings}
          agentName={traceColumn.agent_name}
          onClose={params.closeTrace}
        />
      )}
    </AppShell>
  );
}
