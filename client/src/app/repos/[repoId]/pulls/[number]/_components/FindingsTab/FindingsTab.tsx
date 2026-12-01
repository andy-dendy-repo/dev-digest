"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { SectionLabel, EmptyState } from "@devdigest/ui";
import type { ReviewRecord, RunSummary, PrCommit } from "@devdigest/shared";
import { RunHistory } from "../RunHistory";
import { ReviewRunAccordion, type ReviewRunAccordionHandle } from "../ReviewRunAccordion";
import { findingsByRun, lethalTrifectaFindings, runsById } from "./helpers";
import { IntentStrip } from "../IntentStrip";
import { LiveRunSection } from "./LiveRunSection";
import { LethalTrifectaBanner } from "./LethalTrifectaBanner";
import { s } from "./styles";

interface FindingsTabProps {
  /** Runs still in flight (server-sourced); non-empty → live section + progress note. */
  liveRunIds: string[];
  /** Persisted review runs, newest first. */
  reviews: ReviewRecord[];
  prRuns: RunSummary[] | undefined;
  prCommits: PrCommit[];
  onOpenTrace: (runId: string) => void;
  onDelete: (runId: string) => void;
  onRunDone: () => void;
}

/** "Agent runs" tab: live runs, lethal-trifecta warning, timeline, review runs. */
export function FindingsTab({
  liveRunIds,
  reviews,
  prRuns,
  prCommits,
  onOpenTrace,
  onDelete,
  onRunDone,
}: FindingsTabProps) {
  const t = useTranslations("prReview");
  const running = liveRunIds.length > 0;
  const runs = prRuns ?? [];
  const runById = runsById(runs);

  // Timeline → Review-runs navigation: clicking an agent name in the timeline
  // opens + scrolls to that run's accordion below (an event, not an effect).
  const accordions = React.useRef(new Map<string, ReviewRunAccordionHandle>());
  const goToReview = (runId: string) => accordions.current.get(runId)?.reveal();

  return (
    <section>
      <IntentStrip />
      {running && <LiveRunSection runIds={liveRunIds} onOpenTrace={onOpenTrace} onRunDone={onRunDone} />}

      <LethalTrifectaBanner count={lethalTrifectaFindings(reviews).length} />

      {(runs.length > 0 || prCommits.length > 0) && (
        <div style={s.timelineSection}>
          <SectionLabel
            icon="Activity"
            right={<span style={s.sectionHint}>{t("timeline.hint")}</span>}
          >
            {t("timeline.title")}
          </SectionLabel>
          <RunHistory
            runs={runs}
            commits={prCommits}
            onOpenTrace={onOpenTrace}
            onGoToReview={goToReview}
            onDelete={onDelete}
            findingsByRun={findingsByRun(reviews)}
          />
        </div>
      )}

      <SectionLabel icon="AlertOctagon" right={<span style={s.sectionHint}>{t("reviewRuns.hint")}</span>}>
        {t("reviewRuns.title")}
      </SectionLabel>
      {reviews.length === 0
        ? !running && (
            <EmptyState
              icon="Sparkles"
              title={t("reviewRuns.emptyTitle")}
              body={t("reviewRuns.emptyBody")}
            />
          )
        : reviews.map((review, i) => (
            <ReviewRunAccordion
              key={review.id}
              review={review}
              run={review.run_id ? runById.get(review.run_id) : undefined}
              defaultOpen={i === 0}
              ref={(handle) => {
                const runId = review.run_id;
                if (!runId || !handle) return;
                accordions.current.set(runId, handle);
                return () => {
                  accordions.current.delete(runId);
                };
              }}
            />
          ))}
    </section>
  );
}
