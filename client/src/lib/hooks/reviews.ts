/* hooks/reviews.ts — React Query + SSE hooks for the A2 reviewer.
   Run a review, stream RunEvents live, act on findings. */
"use client";

import React from "react";
import { queryOptions, useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { api, API_BASE } from "@/lib/api";
import { notify } from "@/lib/toast";
import { multiAgentKeys } from "@/lib/hooks/multi-agent";
import type {
  FindingActionKind,
  ReviewRecord,
  ReviewRunResponse,
  RunEvent,
  RunRequest,
  RunSummary,
} from "@devdigest/shared";

export const reviewKeys = {
  all: ["reviews"] as const,
  byPr: (prId: string) => [...reviewKeys.all, prId] as const,
};

/** Runs of a PR. `history` and `active` are siblings, so invalidating one never
    refetches the other. */
export const runKeys = {
  all: ["runs"] as const,
  history: (prId: string) => [...runKeys.all, "history", prId] as const,
  active: (prId: string) => [...runKeys.all, "active", prId] as const,
  trace: (runId: string) => [...runKeys.all, "trace", runId] as const,
};

// ---- Active (in-flight) runs — server-side source of truth ----
export interface ActiveRun {
  run_id: string;
  agent_id: string | null;
  agent_name: string | null;
  ran_at: string | null;
}

/** In-flight runs for a PR, from the server (agent_runs where status='running').
   Survives reloads/devices; polls while anything is running so it self-clears. */
export const prActiveRunsOptions = (prId: string) =>
  queryOptions({
    queryKey: runKeys.active(prId),
    queryFn: () => api.get<ActiveRun[]>(`/pulls/${prId}/runs/active`),
    refetchInterval: (query) => ((query.state.data?.length ?? 0) > 0 ? 4000 : false),
  });

export function usePrActiveRuns(prId: string | null | undefined) {
  return useQuery({ ...prActiveRunsOptions(prId ?? ""), enabled: !!prId });
}

// ---- Full run history for a PR (every agent_runs row, any status) ----
/** All runs for a PR — done, failed (with error), cancelled, running. Survives
   reload (DB-backed). Polls while anything is running so it self-updates. */
export const prRunsOptions = (prId: string) =>
  queryOptions({
    queryKey: runKeys.history(prId),
    queryFn: () => api.get<RunSummary[]>(`/pulls/${prId}/runs`),
    refetchInterval: (query) =>
      (query.state.data ?? []).some((r) => r.status === "running") ? 4000 : false,
  });

export function usePrRuns(prId: string | null | undefined) {
  return useQuery({ ...prRunsOptions(prId ?? ""), enabled: !!prId });
}

// ---- Persisted reviews + findings for a PR ----
export const prReviewsOptions = (prId: string) =>
  queryOptions({
    queryKey: reviewKeys.byPr(prId),
    queryFn: () => api.get<ReviewRecord[]>(`/pulls/${prId}/reviews`),
  });

export function usePrReviews(prId: string | null | undefined) {
  return useQuery({ ...prReviewsOptions(prId ?? ""), enabled: !!prId });
}

/** Delete one run from the PR's run history (+ its trace). */
export function useDeleteRun(prId: string | null | undefined) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (runId: string) => api.del<{ ok: boolean }>(`/runs/${runId}`),
    // Deleting a run also deletes the review it produced (server-side), so drop
    // both the timeline and the Review Runs list from cache.
    onSuccess: () => {
      if (!prId) return;
      qc.invalidateQueries({ queryKey: runKeys.history(prId) });
      qc.invalidateQueries({ queryKey: reviewKeys.byPr(prId) });
    },
  });
}

/** Request cancellation of an in-flight run (takes effect at the next step). */
export function useCancelRun() {
  return useMutation({
    mutationFn: (runId: string) => api.post<{ ok: boolean }>(`/runs/${runId}/cancel`),
  });
}

/** Delete a whole review run (one agent's pass) + its findings. */
export function useDeleteReview(prId: string | null | undefined) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (reviewId: string) => api.del<{ ok: boolean }>(`/reviews/${reviewId}`),
    onSuccess: () => {
      if (prId) qc.invalidateQueries({ queryKey: reviewKeys.byPr(prId) });
    },
  });
}

// ---- Run a review (all enabled agents or a specific agent) ----
export type RunReviewInput = RunRequest & { prId: string };

export function useRunReview() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ prId, agentId, agentIds, all }: RunReviewInput) =>
      api.post<ReviewRunResponse>(`/pulls/${prId}/review`, {
        ...(agentId ? { agentId } : {}),
        ...(agentIds && agentIds.length > 0 ? { agentIds } : {}),
        ...(all ? { all } : {}),
      }),
    onSuccess: (_d, { prId }) => {
      qc.invalidateQueries({ queryKey: reviewKeys.byPr(prId) });
      qc.invalidateQueries({ queryKey: multiAgentKeys.list() });
    },
  });
}

// ---- Finding actions (accept/dismiss) ----
export function useFindingAction() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      findingId,
      action,
      reply,
      prId: _prId,
    }: {
      findingId: string;
      action: FindingActionKind;
      reply?: string;
      prId?: string;
    }) =>
      api.post<{ finding: ReviewRecord["findings"][number]; memoryId?: string }>(
        `/findings/${findingId}/${action}`,
        reply ? { reply } : undefined,
      ),
    onSuccess: (_d, { prId }) => {
      if (prId) qc.invalidateQueries({ queryKey: reviewKeys.byPr(prId) });
    },
  });
}

/**
 * Subscribe to a run's SSE event stream. Returns the accumulated RunEvents and a
 * `running` flag (true until the stream closes). Live status for the
 * RunReviewDropdown / Live Log. Multiple runIds are subscribed in parallel.
 * `onSettled` fires once when every stream has closed (runs done or failed).
 */
export function useRunEvents(runIds: string[], { onSettled }: { onSettled?: () => void } = {}) {
  const [events, setEvents] = React.useState<RunEvent[]>([]);
  // The subscription whose streams have all closed; `running` is derived from it.
  const [settledKey, setSettledKey] = React.useState<string | null>(null);
  const key = runIds.join(",");
  const running = runIds.length > 0 && settledKey !== key;
  // Always the latest callback, without re-subscribing when it changes.
  // Not `React.useEffectEvent`: Next 15's App Router runs its vendored React
  // build, which doesn't export it (tests run on that build too: src/test/next-react.ts).
  const onSettledRef = React.useRef(onSettled);
  React.useLayoutEffect(() => {
    onSettledRef.current = onSettled;
  });
  const settled = () => onSettledRef.current?.();

  React.useEffect(() => {
    if (runIds.length === 0) return;
    const sources: EventSource[] = [];
    let open = runIds.length;

    for (const runId of runIds) {
      const es = new EventSource(`${API_BASE}/runs/${runId}/events`);
      const onMsg = (ev: MessageEvent) => {
        try {
          const parsed = JSON.parse(ev.data) as RunEvent;
          setEvents((prev) => [...prev, parsed]);
          // Runtime agent failures arrive as SSE `error` events (not as a
          // mutation/query error), so the global error toast never sees them —
          // surface them here so the user gets a notification without a reload.
          if (parsed.kind === "error" && parsed.msg) notify.error(parsed.msg);
        } catch {
          /* ignore non-JSON keepalive frames (and dataless native error events) */
        }
      };
      // The server tags events with kind as the SSE `event:` name AND emits them
      // as default messages too in some clients — listen broadly.
      es.onmessage = onMsg;
      for (const kind of ["info", "tool", "result", "error"]) {
        es.addEventListener(kind, onMsg as EventListener);
      }
      es.onerror = () => {
        es.close();
        open -= 1;
        if (open === 0) {
          setSettledKey(key);
          settled();
        }
      };
      sources.push(es);
    }

    return () => {
      for (const es of sources) es.close();
      // The next subscription starts from an empty log.
      setEvents([]);
      setSettledKey(null);
    };
    // `key` stands for `runIds` (a new array every render).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  return { events, running };
}
