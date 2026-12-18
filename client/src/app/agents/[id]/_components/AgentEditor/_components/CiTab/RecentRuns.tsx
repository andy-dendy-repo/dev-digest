"use client";

import React from "react";
import { useTranslations } from "next-intl";
import type { CiRun } from "@devdigest/shared";
import { CiVerdict } from "@/components/ci-verdict";
import { GithubLink } from "@/components/github-link";
import { RelativeTime } from "@/components/relative-time";
import { recentRuns } from "./helpers";
import { s } from "./styles";

/** The agent's 10 most recent CI runs, newest first. */
export function RecentRuns({ runs }: { runs: readonly CiRun[] }) {
  const t = useTranslations("ci");
  const rows = recentRuns(runs);
  return (
    <section style={s.section}>
      <h3 style={s.sectionTitle}>{t("tab.recentRuns")}</h3>
      {rows.length === 0 ? (
        <p style={s.muted}>{t("tab.recentRunsEmpty")}</p>
      ) : (
        <div style={s.runsCard}>
          {rows.map((run) => (
            <div key={run.id} style={s.runRow}>
              <span className="mono">{run.repo ?? t("runs.none")}</span>
              <GithubLink href={run.pr_url} style={s.link}>
                {run.pr_number != null ? `#${run.pr_number}` : t("runs.none")}
              </GithubLink>
              <CiVerdict verdict={run.verdict} />
              <span style={s.muted}>
                {t("tab.findingsSplit", {
                  critical: run.critical ?? 0,
                  warning: run.warning ?? 0,
                  suggestion: run.suggestion ?? 0,
                })}
              </span>
              <span style={{ ...s.muted, marginLeft: "auto" }}>
                <RelativeTime iso={run.ran_at} />
              </span>
              <GithubLink href={run.github_url} style={s.link}>
                {t("github.viewJob")}
              </GithubLink>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
