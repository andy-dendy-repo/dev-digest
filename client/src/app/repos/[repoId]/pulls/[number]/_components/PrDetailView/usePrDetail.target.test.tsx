import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { PrMeta } from "@devdigest/shared";

const h = vi.hoisted(() => ({ replace: vi.fn(), push: vi.fn(), query: "" }));
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(h.query),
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

function setup(query: string) {
  h.query = query;
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider>
  );
  return renderHook(() => usePrDetail("repo-1", "482"), { wrapper }).result;
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("usePrDetail diffTarget (SPEC-02 AC-73, AC-77, AC-79)", () => {
  it("parses file and line from the URL, a missing or invalid line becoming null", () => {
    expect(setup("tab=diff&file=src%2Fa.ts&line=12").current.diffTarget).toEqual({ file: "src/a.ts", line: 12 });
    expect(setup("tab=diff&file=src%2Fa.ts").current.diffTarget).toEqual({ file: "src/a.ts", line: null });
    expect(setup("tab=diff&file=src%2Fa.ts&line=abc").current.diffTarget).toEqual({ file: "src/a.ts", line: null });
  });

  it("is null without a file param", () => {
    expect(setup("tab=diff").current.diffTarget).toBeNull();
    expect(setup("tab=diff&line=3").current.diffTarget).toBeNull();
  });

  it("setTab drops file and line from the URL and keeps other params, so leaving the tab ends the target", () => {
    const result = setup("tab=diff&file=src%2Fa.ts&line=12&trace=run-1");
    result.current.setTab("overview");

    expect(h.replace).toHaveBeenCalledTimes(1);
    const [path, qs] = (h.replace.mock.calls[0]![0] as string).split("?");
    const params = new URLSearchParams(qs);
    expect(path).toBe("/repos/repo-1/pulls/482");
    expect(params.get("tab")).toBe("overview");
    expect(params.has("file")).toBe(false);
    expect(params.has("line")).toBe(false);
    expect(params.get("trace")).toBe("run-1");
  });
});
