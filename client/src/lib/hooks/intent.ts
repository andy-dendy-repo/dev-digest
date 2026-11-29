/* hooks/intent.ts — M3 PR intent: read (polls while deriving) and re-derive. */
"use client";

import { queryOptions, useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { PrIntentResponse } from "@devdigest/shared";

/** Own root: never nested under `pulls`/`runs`, so a run or a PR refresh doesn't refetch it. */
export const intentKeys = {
  all: ["intent"] as const,
  byPr: (prId: string) => [...intentKeys.all, prId] as const,
};

/** Polls every 2 s while the server is deriving, then stops. */
export const prIntentOptions = (prId: string) =>
  queryOptions({
    queryKey: intentKeys.byPr(prId),
    queryFn: () => api.get<PrIntentResponse>(`/pulls/${prId}/intent`),
    refetchInterval: (query) => (query.state.data?.status === "deriving" ? 2000 : false),
  });

export function usePrIntent(prId: string | null | undefined) {
  return useQuery({ ...prIntentOptions(prId ?? ""), enabled: !!prId });
}

/** Starts a derivation (202 → `deriving`); the poll then picks up the result. */
export function useRederiveIntent(prId: string | null | undefined) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api.post<PrIntentResponse>(`/pulls/${prId}/intent`, {}),
    onSuccess: (body) => {
      if (!prId) return;
      qc.setQueryData(intentKeys.byPr(prId), body);
      qc.invalidateQueries({ queryKey: intentKeys.byPr(prId) });
    },
  });
}
