/* PrBriefSection — the "PR BRIEF" block of the Overview: the generate / generating / failed states
   and, once a brief exists, the banner with its summary. Reads the stored brief; only a click generates one. */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Button, SectionLabel, Skeleton } from "@devdigest/ui";
import type { ReviewRecord } from "@devdigest/shared";
import { useGenerateBrief, usePrBrief } from "@/lib/hooks/brief";
import { BriefBanner } from "./_components/BriefBanner";
import { FailureMessage } from "./FailureMessage";
import { briefViewState } from "./helpers";
import { s } from "./styles";

export function PrBriefSection({ prId, reviews }: { prId: string; reviews: readonly ReviewRecord[] }) {
  const t = useTranslations("brief");
  const query = usePrBrief(prId);
  const generate = useGenerateBrief(prId);
  const view = briefViewState({ query, mutation: generate });
  const start = () => generate.mutate();
  const generating = view.state === "generating";

  return (
    <section style={s.section}>
      {/* While the first response is on its way the label is a skeleton too, so the label never precedes its content. */}
      {view.state === "loading" ? (
        <div style={s.card}>
          <div style={s.cardBody}>
            <Skeleton width={90} height={12} />
            <Skeleton width="90%" height={12} />
            <Skeleton width="60%" height={12} />
          </div>
        </div>
      ) : (
        <>
          <SectionLabel icon="FileText">{t("section.label")}</SectionLabel>
          <div role="status" aria-live="polite" style={s.live}>
            {generating ? t("section.generating") : null}
          </div>
        </>
      )}

      {view.state === "loadError" && (
        <div style={s.card}>
          <p style={s.error} role="alert">
            {t("error.loadFailed")}
          </p>
          <Button kind="secondary" size="sm" icon="RefreshCw" onClick={() => void query.refetch()}>
            {t("retry")}
          </Button>
        </div>
      )}

      {(view.state === "empty" || generating) && (
        <div style={s.card}>
          <div style={s.cardBody}>
            {generating ? (
              <>
                <Skeleton width="30%" height={16} />
                <Skeleton width="100%" height={12} />
                <Skeleton width="80%" height={12} />
              </>
            ) : (
              <p style={s.text}>{t("empty.text")}</p>
            )}
          </div>
          <Button kind="primary" size="sm" icon="Sparkles" loading={generating} onClick={start}>
            {t("empty.generate")}
          </Button>
        </div>
      )}

      {view.state === "failed" && (
        <div style={s.card}>
          <FailureMessage error={view.error} />
          <Button kind="secondary" size="sm" icon="RefreshCw" onClick={start}>
            {t("retry")}
          </Button>
        </div>
      )}

      {view.state === "shown" && (
        <BriefBanner
          brief={view.brief}
          stale={view.stale}
          inlineError={view.inlineError}
          reviews={reviews}
          onGenerate={start}
        />
      )}
    </section>
  );
}
