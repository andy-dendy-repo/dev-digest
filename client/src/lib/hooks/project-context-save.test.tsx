import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ContextAttachments } from "@devdigest/shared";
import { contextKeys, useSaveContextAttachments } from "./project-context";

const h = vi.hoisted(() => ({
  settle: [] as { resolve: (v: unknown) => void; reject: (e: unknown) => void }[],
  urls: [] as string[],
  bodies: [] as unknown[],
}));
vi.mock("@/lib/api", () => ({
  api: {
    put: vi.fn((url: string, body: unknown) => {
      h.urls.push(url);
      h.bodies.push(body);
      return new Promise((resolve, reject) => h.settle.push({ resolve, reject }));
    }),
    get: vi.fn(),
  },
}));

function setup() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const key = contextKeys.attachments("agent", "a1");
  qc.setQueryData<ContextAttachments>(key, { paths: [] });
  const invalidate = vi.spyOn(qc, "invalidateQueries");
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={qc}>{children}</QueryClientProvider>
  );
  const { result } = renderHook(() => useSaveContextAttachments("agent", "a1"), { wrapper });
  return { qc, key, invalidate, result };
}

describe("useSaveContextAttachments", () => {
  beforeEach(() => {
    h.settle.length = 0;
    h.urls.length = 0;
    h.bodies.length = 0;
  });

  it("applies each click at once, PUTs in click order, and only the last save settles the cache (AC-30)", async () => {
    const { qc, key, invalidate, result } = setup();

    act(() => result.current.save(["specs/a.md"]));
    act(() => result.current.save(["specs/a.md", "docs/b.md"]));
    // The second click shows at once although the first PUT is still in flight.
    expect(qc.getQueryData<ContextAttachments>(key)?.paths).toEqual(["specs/a.md", "docs/b.md"]);
    await waitFor(() => expect(h.settle).toHaveLength(1)); // the second PUT waits for the first

    await act(async () => h.settle[0]!.resolve({ paths: ["specs/a.md"] }));
    // The first response does not overwrite the queued click and nothing is refetched yet.
    expect(qc.getQueryData<ContextAttachments>(key)?.paths).toEqual(["specs/a.md", "docs/b.md"]);
    expect(invalidate).not.toHaveBeenCalledWith({ queryKey: key });

    await waitFor(() => expect(h.settle).toHaveLength(2));
    await act(async () => h.settle[1]!.resolve({ paths: ["specs/a.md", "docs/b.md"] }));
    await waitFor(() => expect(invalidate).toHaveBeenCalledWith({ queryKey: key }));
    expect(h.urls).toEqual(["/agents/a1/context", "/agents/a1/context"]);
    expect(h.bodies).toEqual([{ paths: ["specs/a.md"] }, { paths: ["specs/a.md", "docs/b.md"] }]);
  });

  it("refetches the server's paths when a save fails (AC-30)", async () => {
    const { key, invalidate, result } = setup();

    act(() => result.current.save(["specs/a.md"]));
    await waitFor(() => expect(h.settle).toHaveLength(1));
    await act(async () => h.settle[0]!.reject(new Error("boom")));

    await waitFor(() => expect(invalidate).toHaveBeenCalledWith({ queryKey: key }));
    expect(result.current.isError).toBe(true);
  });
});
