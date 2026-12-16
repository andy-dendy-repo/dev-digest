import type { UseMutationResult, UseQueryResult } from "@tanstack/react-query";
import type { BriefFailureReason, BriefInput, PrBriefRecord, PrBriefResponse } from "@devdigest/shared";
import { ApiError } from "@/lib/api";
import { FAILURE_REASONS } from "./constants";

/** What the section renders. `generating` covers a server-side run and a POST of this tab. */
export type BriefView =
  | { state: "loading" }
  | { state: "loadError" }
  | { state: "empty" }
  | { state: "generating" }
  | { state: "failed"; error: unknown }
  | { state: "shown"; brief: PrBriefRecord; stale: boolean; inlineError?: unknown };

export function briefViewState({
  query,
  mutation,
}: {
  query: Pick<UseQueryResult<PrBriefResponse>, "data" | "isError" | "isPending">;
  mutation: Pick<UseMutationResult<PrBriefResponse, Error, void>, "isPending" | "error" | "isError">;
}): BriefView {
  if (mutation.isPending) return { state: "generating" };
  const { data } = query;
  // A failed first load has no data; a failed background poll keeps showing the last response.
  if (!data) return query.isError ? { state: "loadError" } : { state: "loading" };
  if (data.status === "generating") return { state: "generating" };

  const inlineError = mutation.isError ? mutation.error : undefined;
  if (!data.brief) return inlineError ? { state: "failed", error: inlineError } : { state: "empty" };
  return { state: "shown", brief: data.brief, stale: data.status === "stale", inlineError };
}

/** Inputs the model did not get (missing or empty), with the reason code, in stored order. */
export function missingInputs(inputs: readonly BriefInput[]) {
  return inputs
    .filter((i) => i.status === "missing" || i.status === "empty")
    .map((i) => ({ input: i.input, status: i.status, reason: i.reason ?? null }));
}

/** Key under `brief.error.*` for a failed generation. */
export function failureKey(error: unknown): BriefFailureReason | "rateLimited" {
  if (error instanceof ApiError) {
    if (error.status === 429) return "rateLimited";
    const reason = (error.details as { reason?: unknown } | undefined)?.reason;
    const known = FAILURE_REASONS.find((r) => r === reason);
    if (known) return known;
  }
  return "internal";
}
