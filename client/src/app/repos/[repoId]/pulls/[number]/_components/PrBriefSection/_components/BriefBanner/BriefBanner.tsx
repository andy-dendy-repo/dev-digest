/* BriefBanner — the brief's summary in the shared VerdictBanner: the latest review's verdict and score
   (none yet → summary only), refresh button + cost on the right, and notes below the summary. */
"use client";

import React from "react";
import { useFormatter, useTranslations } from "next-intl";
import { Button, IconBtn } from "@devdigest/ui";
import type { PrBriefRecord, ReviewRecord } from "@devdigest/shared";
import { RunCostBadge } from "@/components/run-cost-badge";
import { useFormat } from "@/lib/use-format";
import { VerdictBanner } from "../../../VerdictBanner";
import { countBlockers, latestCompletedReview } from "../../../review-verdict";
import { FailureMessage } from "../../FailureMessage";
import { missingInputs } from "../../helpers";
import { s } from "./styles";

export function BriefBanner({
  brief,
  stale,
  inlineError,
  reviews,
  onGenerate,
}: {
  brief: PrBriefRecord;
  stale: boolean;
  inlineError?: unknown;
  reviews: readonly ReviewRecord[];
  onGenerate: () => void;
}) {
  const t = useTranslations("brief");
  const format = useFormat();
  const list = useFormatter();
  const review = latestCompletedReview(reviews);
  const missing = missingInputs(brief.inputs).map((m) =>
    t("banner.missingItem", {
      input: t(`input.${m.input}`),
      reason: m.reason ? t(`reason.${m.reason}`) : t(`status.${m.status}`),
    }),
  );

  const aside = (
    <>
      <span style={s.refresh}>
        <IconBtn icon="RefreshCw" label={t("banner.refresh")} onClick={onGenerate} />
      </span>
      {brief.cost_usd != null ? (
        <RunCostBadge costUsd={brief.cost_usd} tokensIn={brief.tokens_in} tokensOut={brief.tokens_out} variant="split" />
      ) : (
        <span className="mono" style={s.tokens}>
          {t("banner.tokens", { tokens: format.tokenSplit(brief.tokens_in, brief.tokens_out) })}
        </span>
      )}
    </>
  );

  return (
    <VerdictBanner
      verdict={review?.verdict ?? null}
      summary={brief.summary}
      score={review?.score ?? null}
      findingsCount={review?.findings.length ?? 0}
      blockers={review ? countBlockers(review.findings) : 0}
      aside={aside}
    >
      {(missing.length > 0 || stale || inlineError != null) && (
        <div style={s.stack}>
          {missing.length > 0 && <p style={s.note}>{t("banner.generatedWithout", { items: list.list(missing) })}</p>}
          {stale && (
            <div style={s.outdated}>
              <span>{t("banner.outdated")}</span>
              <Button kind="secondary" size="sm" onClick={onGenerate}>
                {t("banner.regenerate")}
              </Button>
            </div>
          )}
          {inlineError != null && <FailureMessage error={inlineError} />}
        </div>
      )}
    </VerdictBanner>
  );
}
