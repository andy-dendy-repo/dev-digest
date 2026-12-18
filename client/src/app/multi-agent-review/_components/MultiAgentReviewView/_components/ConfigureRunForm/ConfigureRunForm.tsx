/* ConfigureRunForm — "Run a Multi-Agent Review": step 1 picks a pull request of
   the active repository, step 2 checks the agents to fan out. Starting a run
   posts the agent ids and opens the results page of the new multi-agent run. */
"use client";

import React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { Button, Checkbox, EmptyState, ErrorState, SelectInput, Skeleton } from "@devdigest/ui";
import { useAgents } from "@/lib/hooks/agents";
import { useRunEstimates } from "@/lib/hooks/multi-agent";
import { usePulls } from "@/lib/hooks/pulls";
import { useRunReview } from "@/lib/hooks/reviews";
import { useActiveRepo } from "@/lib/repo-context";
import { useFormat } from "@/lib/use-format";
import { combinedEstimate, paletteColor } from "./helpers";
import { s } from "./styles";

const MIN_AGENTS = 2;
const LOADING_CARDS = 3;

export function ConfigureRunForm({
  initialPrId,
  initialAgentIds,
}: {
  initialPrId: string | null;
  initialAgentIds: readonly string[];
}) {
  const t = useTranslations("runs.multiAgent.configure");
  const tPage = useTranslations("runs.page");
  const router = useRouter();
  const fmt = useFormat();
  const { repoId } = useActiveRepo();
  const pulls = usePulls(repoId);
  const agents = useAgents();
  const estimates = useRunEstimates();
  const run = useRunReview();

  // `null` = untouched: fall back to the pre-fill (only when the PR is in the active repo).
  const [pickedPrId, setPickedPrId] = React.useState<string | null>(null);
  const [pickedAgents, setPickedAgents] = React.useState<string[] | null>(null);

  const pullList = pulls.data ?? [];
  const agentList = agents.data ?? [];
  const prefillPrId = initialPrId && pullList.some((p) => p.id === initialPrId) ? initialPrId : "";
  const prId = pickedPrId ?? prefillPrId;
  const checked = pickedAgents ?? initialAgentIds.filter((id) => agentList.some((a) => a.id === id));

  const canRun = !!prId && checked.length >= MIN_AGENTS && !run.isPending;
  const estimate = combinedEstimate(checked, estimates.data ?? []);

  const toggle = (agentId: string) =>
    setPickedAgents(checked.includes(agentId) ? checked.filter((id) => id !== agentId) : [...checked, agentId]);

  const start = async () => {
    try {
      const res = await run.mutateAsync({ prId, agentIds: checked });
      if (res.multi_agent_run_id) router.push(`/multi-agent-review/${res.multi_agent_run_id}`);
    } catch {
      // The global mutation toast reports the failure; the form stays as it is.
    }
  };

  const estimateOf = (agentId: string) => estimates.data?.find((e) => e.agent_id === agentId);

  return (
    <div>
      <h1 style={s.title}>{t("title")}</h1>
      <p style={s.subtitle}>{t("subtitle")}</p>

      <section style={s.step} aria-labelledby="mar-step-1">
        <div style={s.stepHead}>
          <span style={s.stepNum}>1</span>
          <h2 id="mar-step-1" style={s.stepTitle}>
            {t("step1")}
          </h2>
        </div>
        {pulls.isPending ? (
          <Skeleton height={42} width={460} />
        ) : pulls.isError ? (
          <ErrorState title={t("loadError")} onRetry={() => void pulls.refetch()} />
        ) : pullList.length === 0 ? (
          <div>
            <p>{t("noPulls")}</p>
            {repoId && (
              <Link href={`/repos/${repoId}/pulls`} style={s.link}>
                {t("noPullsCta")}
              </Link>
            )}
          </div>
        ) : (
          <div style={s.select}>
            <label>
              <span style={s.srOnly}>{t("prLabel")}</span>
              <SelectInput
                mono={false}
                value={prId}
                onChange={setPickedPrId}
                options={[
                  { value: "", label: t("prPlaceholder") },
                  ...pullList.flatMap((p) =>
                    p.id ? [{ value: p.id, label: tPage("prItem", { number: p.number, title: p.title }) }] : [],
                  ),
                ]}
              />
            </label>
          </div>
        )}
      </section>

      <section style={s.step} aria-labelledby="mar-step-2">
        <div style={s.stepHead}>
          <span style={s.stepNum}>2</span>
          <h2 id="mar-step-2" style={s.stepTitle}>
            {t("step2")}
          </h2>
          {!!prId && agentList.length > 0 && (
            <button type="button" style={s.selectAll} onClick={() => setPickedAgents(agentList.map((a) => a.id))}>
              {t("selectAll")}
            </button>
          )}
        </div>
        {!prId ? (
          <EmptyState icon="Users" title={t("pickPrTitle")} body={t("pickPrBody")} />
        ) : agents.isPending ? (
          <div style={s.loading} aria-busy="true">
            {Array.from({ length: LOADING_CARDS }, (_, i) => (
              <Skeleton key={i} height={64} />
            ))}
          </div>
        ) : agents.isError ? (
          <ErrorState title={t("loadError")} onRetry={() => void agents.refetch()} />
        ) : agentList.length === 0 ? (
          <EmptyState
            icon="Cpu"
            title={t("noAgentsTitle")}
            body={t("noAgentsBody")}
            cta={t("noAgentsCta")}
            onCta={() => router.push("/agents")}
          />
        ) : (
          <div style={s.agents}>
            {agentList.map((a, i) => {
              const on = checked.includes(a.id);
              const est = estimateOf(a.id);
              return (
                <div key={a.id} style={s.card(on ? paletteColor(i) : null)} onClick={() => toggle(a.id)}>
                  <div style={s.cardCheck}>
                    <Checkbox checked={on} label={<span style={s.srOnly}>{a.name}</span>} />
                  </div>
                  <div style={s.cardBody}>
                    <div style={s.cardName}>{a.name}</div>
                    {a.description && <div style={s.cardDesc}>{a.description}</div>}
                  </div>
                  <span className="mono" style={s.cardEstimate}>
                    {est?.avg_duration_ms == null && est?.avg_cost_usd == null
                      ? t("estimateNone")
                      : t("estimate", {
                          time: est?.avg_duration_ms == null ? t("estimateNone") : fmt.seconds(est.avg_duration_ms),
                          cost: fmt.cost(est?.avg_cost_usd),
                        })}
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </section>

      <div style={s.footer}>
        <Button kind="primary" icon="Users" disabled={!canRun} loading={run.isPending} onClick={start}>
          {run.isPending ? t("starting") : t("run", { count: checked.length })}
        </Button>
        {(estimate.ms != null || estimate.cost != null) && (
          <span className="mono" style={s.combined}>
            {t("combined", {
              time: estimate.ms == null ? t("estimateNone") : fmt.seconds(estimate.ms),
              cost: fmt.cost(estimate.cost),
            })}
          </span>
        )}
      </div>
    </div>
  );
}
