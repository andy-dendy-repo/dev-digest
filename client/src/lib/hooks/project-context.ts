/* hooks/project-context.ts — Project Context: repo document listing, one document,
   and the ordered path lists attached to an agent or a skill. */
"use client";

import { queryOptions, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { ContextAttachments, ProjectContextDocumentContent, ProjectContextListing } from "@devdigest/shared";

export type ContextOwnerKind = "agent" | "skill";

/** Siblings, not parent/child: saving attachments must not refetch every document body. */
export const contextKeys = {
  all: ["project-context"] as const,
  listing: (repoId: string) => [...contextKeys.all, "listing", repoId] as const,
  document: (repoId: string, path: string) => [...contextKeys.all, "document", repoId, path] as const,
  attachments: (kind: ContextOwnerKind, id: string) => [...contextKeys.all, "attachments", kind, id] as const,
};

const ownerRoute = (kind: ContextOwnerKind, id: string) => `/${kind === "agent" ? "agents" : "skills"}/${id}/context`;

export const contextListingOptions = (repoId: string) =>
  queryOptions({
    queryKey: contextKeys.listing(repoId),
    queryFn: () => api.get<ProjectContextListing>(`/repos/${repoId}/context`),
  });

export const contextDocumentOptions = (repoId: string, path: string) =>
  queryOptions({
    queryKey: contextKeys.document(repoId, path),
    queryFn: () =>
      api.get<ProjectContextDocumentContent>(`/repos/${repoId}/context/document?path=${encodeURIComponent(path)}`),
  });

export const contextAttachmentsOptions = (kind: ContextOwnerKind, id: string) =>
  queryOptions({
    queryKey: contextKeys.attachments(kind, id),
    queryFn: () => api.get<ContextAttachments>(ownerRoute(kind, id)),
  });

export function useContextListing(repoId: string | null | undefined) {
  return useQuery({ ...contextListingOptions(repoId ?? ""), enabled: !!repoId });
}

export function useContextDocument(repoId: string | null | undefined, path: string | null | undefined) {
  return useQuery({ ...contextDocumentOptions(repoId ?? "", path ?? ""), enabled: !!repoId && !!path, retry: false });
}

export function useContextAttachments(kind: ContextOwnerKind, id: string, enabled = true) {
  return useQuery({ ...contextAttachmentsOptions(kind, id), enabled });
}

/**
 * Replace the owner's ordered path list. `save(next)` applies `next` to the cache
 * at once (the next click is computed from it), then queues the PUT: saves for one
 * owner run in click order (`scope`) and only the last queued save settles the cache
 * from the server, so an earlier response never overwrites a later click. A failed
 * save refetches the server's list. The error shows inline (`errorToast: false`).
 */
export function useSaveContextAttachments(kind: ContextOwnerKind, id: string) {
  const qc = useQueryClient();
  const key = contextKeys.attachments(kind, id);
  const mutationKey = [...key, "save"] as const;
  const mutation = useMutation({
    mutationKey,
    scope: { id: `context-${kind}-${id}` },
    mutationFn: (paths: string[]) => api.put<ContextAttachments>(ownerRoute(kind, id), { paths }),
    onSettled: () => {
      // This save still counts as pending here: more than one → a later click is queued.
      if (qc.isMutating({ mutationKey }) > 1) return;
      qc.invalidateQueries({ queryKey: key });
      // "Used by N agents" on the page and in the tabs.
      qc.invalidateQueries({ queryKey: [...contextKeys.all, "listing"] });
    },
    meta: { errorToast: false },
  });
  const save = (paths: string[]) => {
    void qc.cancelQueries({ queryKey: key });
    qc.setQueryData<ContextAttachments>(key, { paths });
    mutation.mutate(paths);
  };
  return { ...mutation, save };
}
