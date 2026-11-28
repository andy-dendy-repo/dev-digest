/* hooks/conventions.ts — React Query hooks for the Conventions page (M2).
     GET   /repos/:id/conventions              → ConventionsView
     POST  /repos/:id/conventions/extract      → ConventionExtractResult (one model call)
     PATCH /conventions/:id                    → edit rule / accept / reject
     PATCH /repos/:id/conventions              → bulk status (Deselect all)
     GET   /repos/:id/conventions/skill-draft  → ConventionSkillDraft (accepted only)
     POST  /repos/:id/conventions/skill        → Skill (convention / extracted) */
"use client";

import { queryOptions, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  BulkConventionStatusRequest,
  ConventionCandidate,
  ConventionExtractResult,
  ConventionSkillDraft,
  ConventionsView,
  CreateConventionSkillRequest,
  Skill,
  UpdateConventionRequest,
} from "@devdigest/shared";
import { api } from "@/lib/api";
import { agentKeys } from "./agents";
import { skillKeys } from "./skills";

/** `list` and `draft` are siblings: invalidating one never refetches the other by prefix. */
export const conventionKeys = {
  all: ["conventions"] as const,
  list: (repoId: string) => [...conventionKeys.all, "list", repoId] as const,
  draft: (repoId: string) => [...conventionKeys.all, "draft", repoId] as const,
};

export const conventionsOptions = (repoId: string) =>
  queryOptions({
    queryKey: conventionKeys.list(repoId),
    queryFn: () => api.get<ConventionsView>(`/repos/${repoId}/conventions`),
  });

export function useConventions(repoId: string | null | undefined) {
  return useQuery({ ...conventionsOptions(repoId ?? ""), enabled: !!repoId });
}

/** The draft is built on open and never reused: a later open must reflect new decisions. */
export function useConventionSkillDraft(repoId: string, enabled: boolean) {
  return useQuery({
    queryKey: conventionKeys.draft(repoId),
    queryFn: () => api.get<ConventionSkillDraft>(`/repos/${repoId}/conventions/skill-draft`),
    enabled,
    gcTime: 0,
    staleTime: 0,
  });
}

/** POST …/extract. The page shows the failure inline, so no global toast. */
export function useExtractConventions(repoId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api.post<ConventionExtractResult>(`/repos/${repoId}/conventions/extract`),
    onSuccess: (res) => {
      // Show the fresh list at once; the refetch brings the server's last_scan_at.
      qc.setQueryData<ConventionsView>(conventionKeys.list(repoId), {
        candidates: res.candidates,
        last_scan_at: new Date().toISOString(),
      });
      qc.invalidateQueries({ queryKey: conventionKeys.list(repoId) });
    },
    meta: { errorToast: false },
  });
}

type Patch = { id: string } & UpdateConventionRequest;

/** PATCH /conventions/:id with an optimistic update of the list (rolled back on error). */
export function useUpdateConvention(repoId: string) {
  const qc = useQueryClient();
  const key = conventionKeys.list(repoId);
  return useMutation({
    mutationFn: ({ id, ...patch }: Patch) => api.patch<ConventionCandidate>(`/conventions/${id}`, patch),
    onMutate: async ({ id, ...patch }: Patch) => {
      await qc.cancelQueries({ queryKey: key });
      const prev = qc.getQueryData<ConventionsView>(key);
      if (prev) {
        qc.setQueryData<ConventionsView>(key, {
          ...prev,
          candidates: prev.candidates.map((c) =>
            c.id === id
              ? {
                  ...c,
                  ...(patch.rule !== undefined ? { rule: patch.rule } : {}),
                  ...(patch.status !== undefined ? { status: patch.status, accepted: patch.status === "accepted" } : {}),
                }
              : c,
          ),
        });
      }
      return { prev };
    },
    onError: (_err, _vars, ctx) => {
      if (ctx?.prev) qc.setQueryData(key, ctx.prev);
    },
    onSettled: () => qc.invalidateQueries({ queryKey: key }),
  });
}

/** PATCH /repos/:id/conventions — one status for many (Deselect all). */
export function useBulkConventionStatus(repoId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: BulkConventionStatusRequest) =>
      api.patch<ConventionsView>(`/repos/${repoId}/conventions`, body),
    onSuccess: (view) => qc.setQueryData(conventionKeys.list(repoId), view),
  });
}

/** POST …/skill. A new skill shows on /skills and in every agent's Skills tab. */
export function useCreateConventionSkill(repoId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateConventionSkillRequest) =>
      api.post<Skill>(`/repos/${repoId}/conventions/skill`, body),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: skillKeys.list() });
      qc.invalidateQueries({ queryKey: agentKeys.all });
    },
    // The modal shows the error (e.g. a taken name) inline.
    meta: { errorToast: false },
  });
}
