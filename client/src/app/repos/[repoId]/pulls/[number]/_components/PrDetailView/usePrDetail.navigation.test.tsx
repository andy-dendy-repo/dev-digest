import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { PrMeta } from "@devdigest/shared";

const h = vi.hoisted(() => ({ replace: vi.fn(), push: vi.fn() }));
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams("tab=overview"),
  useRouter: () => ({ replace: h.replace, push: h.push }),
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
  usePrReviews: () => ({ data: [], refetch: vi.fn() }),
  usePrActiveRuns: () => ({ data: [] }),
  usePrRuns: () => ({ data: [] }),
  useDeleteRun: () => ({ mutate: vi.fn() }),
}));

import { usePrDetail } from "./usePrDetail";

beforeEach(() => {
  vi.clearAllMocks();
});

describe("usePrDetail navigation out of the Overview", () => {
  it("openInDiff pushes a history entry to the diff target, while setTab still replaces (SPEC-02 AC-79, AC-80)", () => {
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider>
    );
    const { result } = renderHook(() => usePrDetail("repo-1", "482"), { wrapper });

    result.current.openInDiff("src/config.ts", 11);
    expect(h.push).toHaveBeenCalledTimes(1);
    expect(h.replace).not.toHaveBeenCalled();
    const [path, qs] = (h.push.mock.calls[0]![0] as string).split("?");
    const params = new URLSearchParams(qs);
    expect(path).toBe("/repos/repo-1/pulls/482");
    expect(params.get("tab")).toBe("diff");
    expect(params.get("file")).toBe("src/config.ts");
    expect(params.get("line")).toBe("11");

    h.push.mockClear();
    result.current.openInDiff("src/limiter.ts", null);
    expect(new URLSearchParams((h.push.mock.calls[0]![0] as string).split("?")[1]).has("line")).toBe(false);

    result.current.setTab("findings");
    expect(h.replace).toHaveBeenCalledTimes(1);
    expect(h.push).toHaveBeenCalledTimes(1);
  });
});
