/* CiTab — "CI deployment": where this agent runs in CI, its latest runs, the "Fail CI on"
   policy, and entry points to the Export to CI wizard and "Update CI config". */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Badge, Button, EmptyState, ErrorState, FormField, Icon, SelectInput, Skeleton } from "@devdigest/ui";
import type { Agent, CiFailOn } from "@devdigest/shared";
import { ApiError } from "@/lib/api";
import { useAgentCi, useUpdateCi } from "@/lib/hooks/ci";
import { useUpdateAgent } from "@/lib/hooks/agents";
import { ExportWizard } from "../../../ExportWizard";
import { CI_FAIL_ON_VALUES } from "../../constants";
import { InstallationRow } from "./InstallationRow";
import { RecentRuns } from "./RecentRuns";
import { UpdateResults } from "./UpdateResults";
import { s } from "./styles";

const SKELETON_ROWS = 3;

export function CiTab({ agent }: { agent: Agent }) {
  const t = useTranslations("ci");
  const tAgents = useTranslations("agents");
  const { data, isLoading, isError, error, refetch } = useAgentCi(agent.id);
  const updateAgent = useUpdateAgent();
  const updateCi = useUpdateCi();
  const [wizardOpen, setWizardOpen] = React.useState(false);

  const installations = data?.installations ?? [];
  const hasInstallations = installations.length > 0;
  const failOnOptions = CI_FAIL_ON_VALUES.map((v) => ({ value: v, label: tAgents(`config.ciFailOnOptions.${v}`) }));
  const openWizard = () => setWizardOpen(true);

  return (
    <div style={s.wrap}>
      <div style={s.header}>
        <h2 style={s.h2}>{t("tab.heading")}</h2>
        {hasInstallations && (
          <Badge dot color="var(--ok)" bg="var(--ok-bg)">
            {t("tab.activeRepos", { count: installations.length })}
          </Badge>
        )}
        <div style={s.headerActions}>
          <Button
            kind="secondary"
            icon="RefreshCw"
            onClick={() => updateCi.mutate(agent.id)}
            disabled={!hasInstallations || updateCi.isPending}
          >
            {updateCi.isPending ? t("tab.updating") : t("tab.updateConfig")}
          </Button>
          {hasInstallations && (
            <Button kind="primary" icon="Plus" onClick={openWizard}>
              {t("tab.addToCi")}
            </Button>
          )}
        </div>
      </div>

      {isLoading ? (
        <div style={s.loading} aria-busy="true">
          {Array.from({ length: SKELETON_ROWS }).map((_, i) => (
            <Skeleton key={i} height={52} />
          ))}
        </div>
      ) : isError ? (
        <ErrorState
          title={t("tab.errorTitle")}
          body={error instanceof ApiError ? error.message : t("tab.errorBody")}
          onRetry={() => refetch()}
        />
      ) : !hasInstallations ? (
        <EmptyState
          icon="Workflow"
          title={t("tab.emptyTitle")}
          body={t("tab.emptyBody")}
          cta={t("tab.addToCi")}
          onCta={openWizard}
          ctaKind="primary"
        />
      ) : (
        <div style={s.stack}>
          {installations.map((inst) => (
            <InstallationRow key={inst.id} inst={inst} />
          ))}
          <button type="button" style={s.addRow} onClick={openWizard}>
            <Icon.Plus size={14} />
            {t("tab.addRepository")}
          </button>
        </div>
      )}

      {updateCi.isError && (
        <p role="alert" style={s.updateErr}>
          {updateCi.error instanceof ApiError ? updateCi.error.message : t("tab.updateError")}
        </p>
      )}
      {updateCi.data && <UpdateResults results={updateCi.data} />}

      <div style={s.failOn}>
        <FormField label={t("tab.failOnLabel")} hint={t("tab.failOnHint")}>
          <SelectInput
            value={agent.ci_fail_on}
            onChange={(v) => updateAgent.mutate({ id: agent.id, patch: { ci_fail_on: v as CiFailOn } })}
            options={failOnOptions}
          />
        </FormField>
      </div>

      {data && <RecentRuns runs={data.runs} />}

      {wizardOpen && <ExportWizard agent={agent} onClose={() => setWizardOpen(false)} />}
    </div>
  );
}
