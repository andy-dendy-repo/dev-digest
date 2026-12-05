/* hooks/blast.ts — M4 blast radius (index read) and prior PRs (GitHub read). */
"use client";

import { queryOptions, useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { BlastRadiusResponse, PrHistoryResponse } from "@devdigest/shared";

/** Own root: never nested under `pulls`/`runs`/`reviews`, so a run or a PR refresh doesn't refetch it. */
export const blastKeys = {
  all: ["blast"] as const,
  radius: (prId: string) => [...blastKeys.all, "radius", prId] as const,
  history: (prId: string) => [...blastKeys.all, "history", prId] as const,
};

export const prBlastOptions = (prId: string) =>
  queryOptions({
    queryKey: blastKeys.radius(prId),
    queryFn: () => api.get<BlastRadiusResponse>(`/pulls/${prId}/blast`),
  });

/** GitHub-backed and slow-changing: keep it fresh for 5 minutes. */
export const prHistoryOptions = (prId: string) =>
  queryOptions({
    queryKey: blastKeys.history(prId),
    queryFn: () => api.get<PrHistoryResponse>(`/pulls/${prId}/history`),
    staleTime: 5 * 60_000,
  });

export function usePrBlast(prId: string | null | undefined) {
  return useQuery({ ...prBlastOptions(prId ?? ""), enabled: !!prId });
}

/** `open` gates the request: history is only fetched once the user expands the block. */
export function usePrHistory(prId: string | null | undefined, open: boolean) {
  return useQuery({ ...prHistoryOptions(prId ?? ""), enabled: !!prId && open });
}
