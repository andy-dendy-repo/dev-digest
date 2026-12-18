/* hooks/ci.ts — Export-to-CI: per-agent CI overview, wizard preview/export/zip,
   "Update CI config", and the workspace CI Runs list + refresh. Mutations keep their
   errors inline (the wizard, tab and page show them), so the global error toast is off. */
"use client";

import { queryOptions, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, apiFetchBlob } from "@/lib/api";
import type {
  AgentCiOverview,
  CiExport,
  CiExportInputBody,
  CiPreview,
  CiRefreshResult,
  CiRun,
  CiUpdateResult,
} from "@devdigest/shared";

export const ciKeys = {
  all: ["ci"] as const,
  agent: (id: string) => [...ciKeys.all, "agent", id] as const,
  runs: () => [...ciKeys.all, "runs"] as const,
};

export const agentCiOptions = (id: string) =>
  queryOptions({
    queryKey: ciKeys.agent(id),
    queryFn: () => api.get<AgentCiOverview>(`/agents/${id}/ci`),
  });

export const ciRunsOptions = () =>
  queryOptions({
    queryKey: ciKeys.runs(),
    queryFn: () => api.get<CiRun[]>("/ci/runs"),
  });

/** Installations + latest runs of one agent. */
export function useAgentCi(agentId: string | null | undefined) {
  return useQuery({ ...agentCiOptions(agentId ?? ""), enabled: !!agentId });
}

/** The workspace's newest CI runs. */
export function useCiRuns() {
  return useQuery(ciRunsOptions());
}

export interface CiRequest {
  agentId: string;
  body: CiExportInputBody;
}

/** Generates the bundle's files for a repo (no side effect on GitHub). */
export function useCiPreview() {
  return useMutation({
    mutationFn: ({ agentId, body }: CiRequest) => api.post<CiPreview>(`/agents/${agentId}/ci/preview`, body),
    meta: { errorToast: false },
  });
}

/** Opens (or reuses) the CI pull request and records the installation. */
export function useExportCi() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ agentId, body }: CiRequest) => api.post<CiExport>(`/agents/${agentId}/export-ci`, body),
    onSuccess: (_d, { agentId }) => qc.invalidateQueries({ queryKey: ciKeys.agent(agentId) }),
    meta: { errorToast: false },
  });
}

/** Downloads the bundle as a zip; the server records the installation. */
export function useCiZip() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ agentId, body }: CiRequest) =>
      apiFetchBlob(`/agents/${agentId}/ci/zip`, { method: "POST", body: JSON.stringify(body) }),
    onSuccess: (_d, { agentId }) => qc.invalidateQueries({ queryKey: ciKeys.agent(agentId) }),
    meta: { errorToast: false },
  });
}

/** "Update CI config": re-exports the agent to each of its installations. */
export function useUpdateCi() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (agentId: string) => api.post<CiUpdateResult>(`/agents/${agentId}/ci/update`),
    onSuccess: (_d, agentId) => qc.invalidateQueries({ queryKey: ciKeys.agent(agentId) }),
    meta: { errorToast: false },
  });
}

/** Ingests verified workflow results from GitHub, then reloads CI data. */
export function useRefreshCiRuns() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (agentId?: string) =>
      api.post<CiRefreshResult>("/ci/runs/refresh", agentId ? { agent_id: agentId } : undefined),
    onSuccess: () => qc.invalidateQueries({ queryKey: ciKeys.all }),
    meta: { errorToast: false },
  });
}
