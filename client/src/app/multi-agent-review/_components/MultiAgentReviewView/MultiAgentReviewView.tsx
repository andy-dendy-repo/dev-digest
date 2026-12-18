/* Multi-Agent Review page — /multi-agent-review. Shows the recent multi-agent
   runs with a "New run" button, or the Configure run form when the workspace has
   no run yet or ?configure=1 is set. ?pr=<prId>&agents=a,b pre-fills the form. */
"use client";

import React from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { Button, ErrorState, Skeleton } from "@devdigest/ui";
import { AppShell } from "@/components/app-shell";
import { PageContainer } from "@/components/page-shell";
import { useMultiAgentRuns } from "@/lib/hooks/multi-agent";
import { ConfigureRunForm } from "./_components/ConfigureRunForm";
import { RecentRuns } from "./_components/RecentRuns";
import { s } from "./styles";

const LOADING_ROWS = 3;

export function MultiAgentReviewView() {
  const t = useTranslations("runs");
  const router = useRouter();
  const params = useSearchParams();
  const runs = useMultiAgentRuns();

  const configureRequested = params.get("configure") === "1";
  const crumbRoot = { label: t("page.crumb"), href: "/multi-agent-review" };
  const showForm = configureRequested || (runs.isSuccess && runs.data.length === 0);
  const crumb = showForm ? [crumbRoot, { label: t("multiAgent.configure.crumb") }] : [{ label: t("page.crumb") }];

  if (!configureRequested && runs.isError) {
    return (
      <AppShell crumb={crumb}>
        <ErrorState
          fullScreen
          title={t("multiAgent.results.loadErrorTitle")}
          onRetry={() => void runs.refetch()}
        />
      </AppShell>
    );
  }

  if (!configureRequested && runs.isPending) {
    return (
      <AppShell crumb={crumb}>
        <div style={s.loading} aria-busy="true">
          {Array.from({ length: LOADING_ROWS }, (_, i) => (
            <Skeleton key={i} height={52} />
          ))}
        </div>
      </AppShell>
    );
  }

  if (showForm) {
    const agentsParam = params.get("agents");
    return (
      <AppShell crumb={crumb}>
        <div style={s.narrow}>
          <ConfigureRunForm
            initialPrId={params.get("pr")}
            initialAgentIds={agentsParam ? agentsParam.split(",").filter(Boolean) : []}
          />
        </div>
      </AppShell>
    );
  }

  return (
    <AppShell crumb={crumb}>
      <PageContainer
        title={t("page.title")}
        actions={
          <Button kind="primary" icon="Plus" onClick={() => router.push("/multi-agent-review?configure=1")}>
            {t("multiAgent.newRun")}
          </Button>
        }
      >
        <RecentRuns runs={runs.data ?? []} />
      </PageContainer>
    </AppShell>
  );
}
