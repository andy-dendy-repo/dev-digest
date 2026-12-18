"use client";

import React from "react";
import { ApiError } from "@/lib/api";
import { useFindingEvalCase, useLearnFinding } from "@/lib/hooks/multi-agent";

/** What happened to one finding's Learn / Turn into eval case actions. */
export interface CaptureState {
  learned: boolean;
  evalAdded: boolean;
  learnError: string | null;
  evalError: string | null;
}

export const EMPTY_CAPTURE: CaptureState = { learned: false, evalAdded: false, learnError: null, evalError: null };

/** The reasons the server gives; anything else is shown as a generic failure. */
const KNOWN_REASONS = ["diff_unavailable", "agent_missing"] as const;

export function reasonOf(error: unknown): (typeof KNOWN_REASONS)[number] | "generic" {
  const code = error instanceof ApiError ? error.code : undefined;
  return KNOWN_REASONS.find((r) => r === code) ?? "generic";
}

/** Learn / eval-case actions with their per-finding outcome, kept above the
    finding cards so a collapsed card keeps its "Learned" state until reload. */
export function useFindingCapture() {
  const learn = useLearnFinding();
  const evalCase = useFindingEvalCase();
  const [states, setStates] = React.useState<Record<string, CaptureState>>({});

  const patch = (id: string, change: Partial<CaptureState>) =>
    setStates((cur) => ({ ...cur, [id]: { ...(cur[id] ?? EMPTY_CAPTURE), ...change } }));

  return {
    stateOf: (id: string): CaptureState => states[id] ?? EMPTY_CAPTURE,
    learnPending: (id: string) => learn.isPending && learn.variables === id,
    evalPending: (id: string) => evalCase.isPending && evalCase.variables === id,
    learn: async (id: string) => {
      try {
        await learn.mutateAsync(id);
        patch(id, { learned: true, learnError: null });
      } catch (e) {
        patch(id, { learnError: reasonOf(e) });
      }
    },
    evalCase: async (id: string) => {
      try {
        await evalCase.mutateAsync(id);
        patch(id, { evalAdded: true, evalError: null });
      } catch (e) {
        patch(id, { evalError: reasonOf(e) });
      }
    },
  };
}
