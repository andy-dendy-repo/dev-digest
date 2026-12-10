/* hooks/brief.ts — PR Brief: read the stored brief (polls while generating) and generate a new one. */
"use client";

import { queryOptions, useIsMutating, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { PrBriefResponse } from "@devdigest/shared";

/** Own root: never nested under `pulls`/`intent`/`runs`, so a run or a PR refresh doesn't refetch it. */
export const briefKeys = {
  all: ["brief"] as const,
  byPr: (prId: string) => [...briefKeys.all, prId] as const,
  generate: (prId: string) => [...briefKeys.all, "generate", prId] as const,
};

/** Polls every 2 s while the server is generating, then stops. */
export const prBriefOptions = (prId: string) =>
  queryOptions({
    queryKey: briefKeys.byPr(prId),
    queryFn: () => api.get<PrBriefResponse>(`/pulls/${prId}/brief`),
    refetchInterval: (query) => (query.state.data?.status === "generating" ? 2000 : false),
  });

/** Reads only; mounting never generates a brief. */
export function usePrBrief(prId: string | null | undefined) {
  return useQuery({ ...prBriefOptions(prId ?? ""), enabled: !!prId });
}

/** Generates (or regenerates) the brief; the section shows a failure inline, so no global toast. */
export function useGenerateBrief(prId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationKey: briefKeys.generate(prId),
    mutationFn: () => api.post<PrBriefResponse>(`/pulls/${prId}/brief`),
    onSuccess: (body) => {
      qc.setQueryData(briefKeys.byPr(prId), body);
    },
    meta: { errorToast: false },
  });
}

/** True while a POST of this PR's brief is in flight, wherever it was started. */
export function useIsGeneratingBrief(prId: string): boolean {
  return useIsMutating({ mutationKey: briefKeys.generate(prId) }) > 0;
}
