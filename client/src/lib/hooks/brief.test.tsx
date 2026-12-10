import React from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import type { PrBriefResponse } from "@devdigest/shared";
import { createTestQueryClient } from "@/test/render";
import { briefRecord, briefResponse } from "@/test/brief-fixtures";

const h = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock("@/lib/api", async (orig) => {
  const actual = await orig<typeof import("@/lib/api")>();
  return { ...actual, api: { ...actual.api, get: h.get, post: h.post } };
});

import { ApiError } from "@/lib/api";
import { briefKeys, prBriefOptions, useGenerateBrief, usePrBrief } from "./brief";

function wrapperFor(queryClient = createTestQueryClient()) {
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
  return { wrapper, queryClient };
}

beforeEach(() => {
  vi.clearAllMocks();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("brief hooks", () => {
  it("mounting only reads the brief (GET) and never generates one", async () => {
    h.get.mockResolvedValue(briefResponse("none", null));
    const { wrapper } = wrapperFor();
    const { result } = renderHook(() => usePrBrief("pr-1"), { wrapper });

    await vi.waitFor(() => expect(result.current.data).toEqual(briefResponse("none", null)));
    expect(h.get).toHaveBeenCalledTimes(1);
    expect(h.get.mock.calls[0]![0]).toBe("/pulls/pr-1/brief");
    expect(h.post).not.toHaveBeenCalled();
  });

  it("does not fetch while there is no PR id yet", () => {
    const { wrapper } = wrapperFor();
    renderHook(() => usePrBrief(null), { wrapper });
    expect(h.get).not.toHaveBeenCalled();
  });

  it("mutate sends exactly one POST, stores the response in the cache and keeps errors out of the global toast", async () => {
    const ready = briefResponse("ready", briefRecord());
    h.post.mockResolvedValue(ready);
    const { wrapper, queryClient } = wrapperFor();
    const { result } = renderHook(() => useGenerateBrief("pr-1"), { wrapper });

    await act(async () => {
      result.current.mutate();
    });
    await vi.waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(h.post).toHaveBeenCalledTimes(1);
    expect(h.post.mock.calls[0]![0]).toBe("/pulls/pr-1/brief");
    expect(queryClient.getQueryData(briefKeys.byPr("pr-1"))).toEqual(ready);

    // The section shows the failure inline, so the global MutationCache toast must stay quiet.
    h.post.mockRejectedValue(new ApiError("boom", 502, "brief_generation_failed", { reason: "provider_error" }));
    await act(async () => {
      result.current.mutate();
    });
    await vi.waitFor(() => expect(result.current.isError).toBe(true));
    const mutation = queryClient.getMutationCache().getAll().at(-1);
    expect(mutation?.meta).toMatchObject({ errorToast: false });
  });

  it("is keyed under its own root, not under the PR/intent keys", () => {
    expect(briefKeys.all).toEqual(["brief"]);
    expect(briefKeys.byPr("pr-1")).toEqual(["brief", "pr-1"]);
  });

  it("polls every 2 s while generating, then stops at ready", async () => {
    vi.useFakeTimers();
    const generating: PrBriefResponse = briefResponse("generating", null);
    h.get.mockResolvedValueOnce(generating).mockResolvedValue(briefResponse("ready", briefRecord()));
    const { wrapper } = wrapperFor();
    const { result } = renderHook(() => usePrBrief("pr-1"), { wrapper });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(result.current.data?.status).toBe("generating");
    expect(h.get).toHaveBeenCalledTimes(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1900);
    });
    expect(h.get).toHaveBeenCalledTimes(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(200);
    });
    expect(h.get).toHaveBeenCalledTimes(2);
    expect(result.current.data?.status).toBe("ready");

    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });
    expect(h.get).toHaveBeenCalledTimes(2);
  });

  it("prBriefOptions polls only for the generating status", () => {
    type IntervalFn = (q: { state: { data: { status: string } | undefined } }) => unknown;
    const interval = prBriefOptions("pr-1").refetchInterval as unknown as IntervalFn;
    const at = (status?: string) => interval({ state: { data: status ? { status } : undefined } });
    expect(at("generating")).toBe(2000);
    for (const s of ["none", "ready", "stale", undefined]) expect(at(s)).toBe(false);
  });
});
