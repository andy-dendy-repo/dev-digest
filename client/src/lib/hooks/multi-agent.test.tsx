import React from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { createTestQueryClient } from "@/test/render";

vi.mock("@/lib/toast", () => ({ notify: { error: vi.fn() } }));
vi.mock("@/lib/api", () => ({ API_BASE: "http://api.test", api: { get: vi.fn(), post: vi.fn() } }));

import { api } from "@/lib/api";
import { useMultiAgentRun, useLearnFinding, multiAgentKeys } from "./multi-agent";
import { useRunReview } from "./reviews";

const get = vi.mocked(api.get);
const post = vi.mocked(api.post);

function wrapperFor(client = createTestQueryClient()) {
  return {
    client,
    wrapper: ({ children }: { children: React.ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  };
}

beforeEach(() => {
  get.mockReset();
  post.mockReset();
});
afterEach(() => vi.useRealTimers());

describe("useMultiAgentRun", () => {
  it("polls every 3 s while the run is running and stops once it is done (AC-70)", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    get
      .mockResolvedValueOnce({ id: "m1", status: "running" })
      .mockResolvedValueOnce({ id: "m1", status: "running" })
      .mockResolvedValue({ id: "m1", status: "done" });
    const { wrapper } = wrapperFor();
    const { result } = renderHook(() => useMultiAgentRun("m1"), { wrapper });

    await waitFor(() => expect(result.current.data?.status).toBe("running"));
    expect(get).toHaveBeenCalledTimes(1);
    expect(get).toHaveBeenCalledWith("/multi-agent-runs/m1");

    await act(async () => {
      await vi.advanceTimersByTimeAsync(3100);
    });
    expect(get).toHaveBeenCalledTimes(2);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3100);
    });
    await waitFor(() => expect(result.current.data?.status).toBe("done"));
    expect(get).toHaveBeenCalledTimes(3);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(10000);
    });
    expect(get).toHaveBeenCalledTimes(3);
  });

  it("does not fetch without an id", () => {
    const { wrapper } = wrapperFor();
    renderHook(() => useMultiAgentRun(null), { wrapper });
    expect(get).not.toHaveBeenCalled();
  });
});

describe("useRunReview", () => {
  it("posts agentIds when non-empty, omits them otherwise, and invalidates the run list (AC-47)", async () => {
    post.mockResolvedValue({ multi_agent_run_id: "m1" });
    const { wrapper, client } = wrapperFor();
    const invalidate = vi.spyOn(client, "invalidateQueries");
    const { result } = renderHook(() => useRunReview(), { wrapper });

    await act(async () => {
      await result.current.mutateAsync({ prId: "p1", agentIds: ["a", "b"] });
    });
    expect(post).toHaveBeenLastCalledWith("/pulls/p1/review", { agentIds: ["a", "b"] });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: multiAgentKeys.list() });

    await act(async () => {
      await result.current.mutateAsync({ prId: "p1", agentId: "a", agentIds: [] });
    });
    expect(post).toHaveBeenLastCalledWith("/pulls/p1/review", { agentId: "a" });
  });
});

describe("useLearnFinding", () => {
  it("posts to the learn endpoint and opts out of the global error toast", async () => {
    post.mockResolvedValue({ memory_id: "m", created: true });
    const { wrapper, client } = wrapperFor();
    const { result } = renderHook(() => useLearnFinding(), { wrapper });
    await act(async () => {
      await result.current.mutateAsync("f1");
    });
    expect(post).toHaveBeenCalledWith("/findings/f1/learn");
    const meta = client.getMutationCache().getAll()[0]?.options.meta;
    expect(meta).toEqual({ errorToast: false });
  });
});
