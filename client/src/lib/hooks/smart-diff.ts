/* hooks/smart-diff.ts — M3 Smart Diff: files grouped by role + finding lines (no LLM, no GitHub). */
"use client";

import { queryOptions, useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { SmartDiffResponse } from "@devdigest/shared";

/** Own root: a run or a PR refresh doesn't refetch it; `onRunDone` invalidates it explicitly. */
export const smartDiffKeys = {
  all: ["smart-diff"] as const,
  byPr: (prId: string) => [...smartDiffKeys.all, prId] as const,
};

export const prSmartDiffOptions = (prId: string) =>
  queryOptions({
    queryKey: smartDiffKeys.byPr(prId),
    queryFn: () => api.get<SmartDiffResponse>(`/pulls/${prId}/smart-diff`),
  });

export function useSmartDiff(prId: string | null | undefined) {
  return useQuery({ ...prSmartDiffOptions(prId ?? ""), enabled: !!prId });
}
