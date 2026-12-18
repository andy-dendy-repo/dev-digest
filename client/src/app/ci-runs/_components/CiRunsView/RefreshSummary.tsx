"use client";

import React from "react";
import { useTranslations } from "next-intl";
import type { CiRefreshResult } from "@devdigest/shared";
import { s } from "./styles";

/** Outcome of a refresh: counts, each rejected run with a readable reason, and installations that failed. */
export function RefreshSummary({ result }: { result: CiRefreshResult }) {
  const t = useTranslations("ci");
  const hasDetails = result.rejected.length > 0 || result.failed.length > 0;
  return (
    <div style={s.summary} role="status" aria-live="polite" aria-label={t("runs.summaryLabel")}>
      <div style={s.summaryTitle}>
        {t("runs.summary", { ingested: result.ingested, rejected: result.rejected.length })}
      </div>
      {hasDetails && (
        <ul style={s.summaryList}>
          {result.rejected.map((r, i) => (
            // One run can be rejected once per installation on the same repo, so the index keeps keys unique.
            <li key={`${r.repo}#${r.github_run_id}#${i}`}>
              {t("runs.rejectedItem", {
                repo: r.repo,
                runId: r.github_run_id,
                reason: t(`rejectReason.${r.reason}`),
              })}
            </li>
          ))}
          {result.failed.map((f, i) => (
            <li key={`${f.repo}#${i}`}>{t("runs.failedItem", { repo: f.repo, message: f.message })}</li>
          ))}
        </ul>
      )}
    </div>
  );
}
