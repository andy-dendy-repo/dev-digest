/* RecentRuns — the 10 newest multi-agent runs; each row opens its results page. */
"use client";

import React from "react";
import Link from "next/link";
import { useFormatter, useTranslations } from "next-intl";
import type { MultiAgentRunSummary } from "@devdigest/shared";
import { useFormat } from "@/lib/use-format";
import { statusKey } from "./helpers";
import { s } from "./styles";

export function RecentRuns({ runs }: { runs: readonly MultiAgentRunSummary[] }) {
  const t = useTranslations("runs.multiAgent.recent");
  const intl = useFormatter();
  const fmt = useFormat();

  return (
    <section aria-label={t("label")}>
      <div style={s.title}>{t("title")}</div>
      <div style={s.list}>
        {runs.map((r) => {
          const key = statusKey(r);
          return (
            <Link key={r.id} href={`/multi-agent-review/${r.id}`} style={s.row}>
              <span style={s.pr}>
                <span className="mono" style={s.prNumber}>
                  #{r.pr_number}
                </span>
                {r.pr_title}
              </span>
              <span style={s.meta}>{t("agents", { count: r.agent_count })}</span>
              <span style={s.meta}>
                {intl.dateTime(new Date(r.ran_at), { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" })}
              </span>
              <span style={s.status(key === "running")}>{t(key, { failed: r.failed_count })}</span>
              <span className="mono" style={s.meta}>
                {r.total_duration_ms == null ? t("noTime") : fmt.seconds(r.total_duration_ms)} · {fmt.cost(r.total_cost_usd)}
              </span>
            </Link>
          );
        })}
      </div>
    </section>
  );
}
