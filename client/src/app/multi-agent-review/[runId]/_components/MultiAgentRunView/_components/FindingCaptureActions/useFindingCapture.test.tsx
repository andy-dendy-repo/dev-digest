import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { createTestQueryClient } from "@/test/render";

vi.mock("@/lib/toast", () => ({ notify: { error: vi.fn() } }));
vi.mock("@/lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api")>();
  return { ...actual, api: { get: vi.fn(), post: vi.fn() } };
});

import { api, ApiError } from "@/lib/api";
import { useFindingCapture } from "./useFindingCapture";

const post = vi.mocked(api.post);

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function setup() {
  const client = createTestQueryClient();
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return renderHook(() => useFindingCapture(), { wrapper });
}

beforeEach(() => post.mockReset());

describe("useFindingCapture: concurrent clicks (F1)", () => {
  it("keeps the learned state of A and B when B is clicked before A resolves", async () => {
    const a = deferred<unknown>();
    const b = deferred<unknown>();
    post.mockReturnValueOnce(a.promise as never).mockReturnValueOnce(b.promise as never);
    const { result } = setup();

    act(() => {
      void result.current.learn("fa");
    });
    act(() => {
      void result.current.learn("fb");
    });
    await act(async () => {
      a.resolve({});
      b.resolve({});
    });

    await waitFor(() => expect(result.current.stateOf("fb").learned).toBe(true));
    expect(result.current.stateOf("fa").learned).toBe(true);
  });

  it("keeps the error of A when B is clicked before A fails", async () => {
    const a = deferred<unknown>();
    const b = deferred<unknown>();
    post.mockReturnValueOnce(a.promise as never).mockReturnValueOnce(b.promise as never);
    const { result } = setup();

    act(() => {
      void result.current.learn("fa");
    });
    act(() => {
      void result.current.learn("fb");
    });
    await act(async () => {
      a.reject(new ApiError("no diff", 409, "diff_unavailable"));
      b.resolve({});
    });

    await waitFor(() => expect(result.current.stateOf("fb").learned).toBe(true));
    expect(result.current.stateOf("fa").learnError).toBe("diff_unavailable");
    expect(result.current.stateOf("fa").learned).toBe(false);
  });
});
