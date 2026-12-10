"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { SectionLabel } from "@devdigest/ui";
import type { ReviewRecord } from "@devdigest/shared";
import { useIsGeneratingBrief, usePrBrief } from "@/lib/hooks/brief";
import { BlastRadiusCard } from "../BlastRadiusCard";
import { IntentCard } from "../IntentCard";
import { PrBriefSection } from "../PrBriefSection";
import { ReviewFocusCard } from "../ReviewFocusCard";
import { RiskAreas } from "../RiskAreas";
import { usePrContext } from "../pr-context";
import { overviewLayout } from "./helpers";
import { s } from "./styles";

interface OverviewTabProps {
  prBody: string | null | undefined;
  reviews: readonly ReviewRecord[];
  /** Paths of the files in this PR's diff (what a brief reference may open). */
  changedPaths: readonly string[];
  /** Open Files changed at a file (and line, when known). */
  onOpenFile: (path: string, line: number | null) => void;
}

export function OverviewTab({ prBody, reviews, changedPaths, onOpenFile }: OverviewTabProps) {
  const t = useTranslations("prReview");
  const { prId } = usePrContext();
  const { data } = usePrBrief(prId);
  const postPending = useIsGeneratingBrief(prId);
  const layout = overviewLayout(data, postPending);
  const brief = layout === "brief" ? data?.brief : null;

  return (
    <>
      <PrBriefSection prId={prId} reviews={reviews} />

      {layout === "plain" ? (
        <>
          <IntentCard prBody={prBody} />
          <BlastRadiusCard />
        </>
      ) : (
        <>
          <div data-brief-row style={s.briefRow}>
            <IntentCard
              prBody={prBody}
              flush
              footer={
                brief ? (
                  <RiskAreas risks={brief.risks.risks} changedPaths={changedPaths} onOpenFile={onOpenFile} />
                ) : (
                  <RiskAreas risks={[]} changedPaths={changedPaths} onOpenFile={onOpenFile} loading />
                )
              }
            />
            <BlastRadiusCard flush />
          </div>
          <ReviewFocusCard
            items={brief?.review_focus ?? []}
            changedPaths={changedPaths}
            onOpenFile={onOpenFile}
            loading={!brief}
          />
        </>
      )}

      {prBody && (
        <section>
          <SectionLabel icon="MessageSquare">{t("overview.description")}</SectionLabel>
          <div style={s.descriptionBox}>{prBody}</div>
        </section>
      )}
    </>
  );
}
