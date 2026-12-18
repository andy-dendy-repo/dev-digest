/* hooks/multi-agent.ts — React Query hooks for multi-agent runs, run estimates
   and the Learn / Turn-into-eval-case actions on a finding. */
"use client";

import { queryOptions, useMutation, useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type {
  AgentEstimate,
  EvalCaseFromFindingResponse,
  LearnFindingResponse,
  MultiAgentRun,
  MultiAgentRunSummary,
} from "@devdigest/shared";

export const multiAgentKeys = {
  all: ["multi-agent"] as const,
  list: () => [...multiAgentKeys.all, "list"] as const,
  detail: (id: string) => [...multiAgentKeys.all, "detail", id] as const,
  estimates: () => [...multiAgentKeys.all, "estimates"] as const,
};

/** Poll interval while any agent of the run is still running (ms). */
const RUNNING_POLL_MS = 3000;

export const multiAgentRunsOptions = () =>
  queryOptions({
    queryKey: multiAgentKeys.list(),
    queryFn: () => api.get<MultiAgentRunSummary[]>("/multi-agent-runs"),
  });

export const multiAgentRunOptions = (id: string) =>
  queryOptions({
    queryKey: multiAgentKeys.detail(id),
    queryFn: () => api.get<MultiAgentRun>(`/multi-agent-runs/${id}`),
    refetchInterval: (query) => (query.state.data?.status === "running" ? RUNNING_POLL_MS : false),
  });

export const runEstimatesOptions = () =>
  queryOptions({
    queryKey: multiAgentKeys.estimates(),
    queryFn: () => api.get<AgentEstimate[]>("/run-estimates"),
  });

export function useMultiAgentRuns() {
  return useQuery(multiAgentRunsOptions());
}

export function useMultiAgentRun(id: string | null | undefined) {
  return useQuery({ ...multiAgentRunOptions(id ?? ""), enabled: !!id });
}

export function useRunEstimates() {
  return useQuery(runEstimatesOptions());
}

/** Store a finding as a repo learning. The caller shows failures inline. */
export function useLearnFinding() {
  return useMutation({
    mutationFn: (findingId: string) => api.post<LearnFindingResponse>(`/findings/${findingId}/learn`),
    meta: { errorToast: false },
  });
}

/** Turn a finding into an eval case. The caller shows failures inline. */
export function useFindingEvalCase() {
  return useMutation({
    mutationFn: (findingId: string) =>
      api.post<EvalCaseFromFindingResponse>(`/findings/${findingId}/eval-case`),
    meta: { errorToast: false },
  });
}
