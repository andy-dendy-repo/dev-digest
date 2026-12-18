/* FindingCaptureActions — "Learn" and "Turn into eval case" buttons for one
   finding. Success turns the button into a disabled done state; a failure shows
   its reason and leaves the button enabled. */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Button } from "@devdigest/ui";
import type { CaptureState } from "./useFindingCapture";
import { s } from "./styles";

export function FindingCaptureActions({
  state,
  learnPending,
  evalPending,
  onLearn,
  onEvalCase,
}: {
  state: CaptureState;
  learnPending: boolean;
  evalPending: boolean;
  onLearn: () => void;
  onEvalCase: () => void;
}) {
  const t = useTranslations("runs.multiAgent.results");
  return (
    <>
      <Button
        kind="ghost"
        size="sm"
        icon="Brain"
        disabled={state.learned || learnPending}
        onClick={onLearn}
      >
        {state.learned ? t("learned") : t("learn")}
      </Button>
      {state.learnError && <span role="alert" style={s.error}>{t(`reason.${state.learnError}`)}</span>}
      <Button
        kind="ghost"
        size="sm"
        icon="FlaskConical"
        disabled={state.evalAdded || evalPending}
        onClick={onEvalCase}
      >
        {state.evalAdded ? t("evalCaseAdded") : t("evalCase")}
      </Button>
      {state.evalError && <span role="alert" style={s.error}>{t(`reason.${state.evalError}`)}</span>}
    </>
  );
}
