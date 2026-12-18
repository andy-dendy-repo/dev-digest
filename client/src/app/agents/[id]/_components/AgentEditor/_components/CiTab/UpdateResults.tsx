"use client";

import React from "react";
import { useTranslations } from "next-intl";
import type { CiUpdateResult } from "@devdigest/shared";
import { GithubLink } from "@/components/github-link";
import { s } from "./styles";

/** Per-repository outcome of "Update CI config": the PR link or the error message. */
export function UpdateResults({ results }: { results: CiUpdateResult }) {
  const t = useTranslations("ci");
  return (
    <section style={s.section} aria-label={t("tab.updateResultsLabel")} aria-live="polite">
      <h3 style={s.sectionTitle}>{t("tab.updateResultsTitle")}</h3>
      <div style={s.runsCard}>
        {results.map((r) => (
          <div key={r.repo} style={s.runRow}>
            <span className="mono">{r.repo}</span>
            {r.error ? (
              <span style={s.updateErr}>{r.error}</span>
            ) : (
              <GithubLink href={r.pr_url} style={s.link}>
                {t("tab.updateOk")}
              </GithubLink>
            )}
          </div>
        ))}
      </div>
    </section>
  );
}
