/* useDiffFindings — the latest findings for the Files changed tab, plus the
   accept/dismiss wiring and GitHub deep links the diff-viewer needs. */
"use client";

import React from "react";
import type { FindingActionKind, FindingRecord, ReviewRecord } from "@devdigest/shared";
import type { DiffFindingApi } from "@/components/diff-viewer";
import { useFindingAction } from "@/lib/hooks/reviews";
import { githubBlobUrl } from "@/lib/github-urls";
import { usePrContext } from "../pr-context";
import { findingsByPath, latestFindingsPerAgent } from "./helpers";

interface DiffFindings extends Pick<DiffFindingApi, "byPath" | "pending" | "onAction" | "fileHref"> {
  /** The findings shown inline (latest review per agent). */
  selected: FindingRecord[];
}

export function useDiffFindings(prId: string | null, reviews: ReviewRecord[]): DiffFindings {
  const { repoFullName, headSha } = usePrContext();
  const action = useFindingAction();

  const selected = React.useMemo(() => latestFindingsPerAgent(reviews), [reviews]);
  const byPath = React.useMemo(() => findingsByPath(selected), [selected]);

  return {
    selected,
    byPath,
    pending: action.isPending,
    onAction: (f: FindingRecord, act: FindingActionKind) => {
      if (prId) action.mutate({ findingId: f.id, action: act, prId });
    },
    fileHref: (f: FindingRecord) =>
      repoFullName && headSha ? githubBlobUrl(repoFullName, headSha, f.file, f.start_line, f.end_line) : undefined,
  };
}
