import React from "react";
import { describe, it, expect, vi } from "vitest";
import { renderHook } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { PrMeta } from "@devdigest/shared";

const { refetchReviews } = vi.hoisted(() => ({ refetchReviews: vi.fn() }));

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
}));
vi.mock("@/lib/repo-context", () => ({
  useActiveRepo: () => ({ activeRepo: { id: "repo-1", full_name: "acme/api" } }),
  useRepoNotFound: () => false,
}));
vi.mock("@/lib/hooks/pulls", () => ({
  usePulls: () => ({ data: [{ id: "pr-uuid", number: 482 } as PrMeta], isLoading: false }),
  usePullDetail: () => ({ data: undefined, isLoading: false, isError: false, refetch: vi.fn() }),
}));
vi.mock("@/lib/hooks/reviews", () => ({
  runKeys: {
    active: (id: string) => ["runs", "active", id],
    history: (id: string) => ["runs", "history", id],
  },
  usePrReviews: () => ({ data: [], refetch: refetchReviews }),
  usePrActiveRuns: () => ({ data: [] }),
  usePrRuns: () => ({ data: [] }),
  useDeleteRun: () => ({ mutate: vi.fn() }),
}));

import { usePrDetail } from "./usePrDetail";
import { intentKeys } from "@/lib/hooks/intent";
import { smartDiffKeys } from "@/lib/hooks/smart-diff";

describe("usePrDetail", () => {
  it("refreshes the PR intent and the smart-diff when the live runs settle", () => {
    const queryClient = new QueryClient();
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    );
    const { result } = renderHook(() => usePrDetail("repo-1", "482"), { wrapper });

    result.current.onRunDone();

    expect(invalidate).toHaveBeenCalledWith({ queryKey: intentKeys.byPr("pr-uuid") });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: smartDiffKeys.byPr("pr-uuid") });
  });

  it("refetches the PR's reviews when the live runs settle, so the Overview banner shows the newest review", () => {
    refetchReviews.mockClear();
    const queryClient = new QueryClient();
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    );
    const { result } = renderHook(() => usePrDetail("repo-1", "482"), { wrapper });
    expect(refetchReviews).not.toHaveBeenCalled();

    result.current.onRunDone();

    expect(refetchReviews).toHaveBeenCalledTimes(1);
  });
});
