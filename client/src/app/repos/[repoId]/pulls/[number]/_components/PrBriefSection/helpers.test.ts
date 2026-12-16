import { describe, it, expect } from "vitest";
import { ApiError } from "@/lib/api";
import { briefRecord, briefResponse, inputsWith } from "@/test/brief-fixtures";
import { briefViewState, missingInputs } from "./helpers";

type Args = Parameters<typeof briefViewState>[0];

/** A minimal query/mutation pair; only the fields the view state may read are filled. */
function args(
  query: { data?: ReturnType<typeof briefResponse>; isError?: boolean },
  mutation: { isPending?: boolean; error?: unknown } = {},
): Args {
  return {
    query: { data: query.data, isError: query.isError ?? false, isPending: !query.data && !query.isError, isLoading: !query.data && !query.isError },
    mutation: { isPending: mutation.isPending ?? false, error: mutation.error ?? null, isError: mutation.error != null },
  } as unknown as Args;
}

const providerError = new ApiError("boom", 502, "brief_generation_failed", { reason: "invalid_output" });

describe("briefViewState", () => {
  it("maps the server status and the mutation to one view state", () => {
    expect(briefViewState(args({})).state).toBe("loading");
    expect(briefViewState(args({ isError: true })).state).toBe("loadError");
    expect(briefViewState(args({ data: briefResponse("none", null) })).state).toBe("empty");

    expect(briefViewState(args({ data: briefResponse("generating", null) })).state).toBe("generating");
    // a request of this tab in flight is "generating" even before the server says so
    expect(briefViewState(args({ data: briefResponse("none", null) }, { isPending: true })).state).toBe("generating");

    const ready = briefViewState(args({ data: briefResponse("ready", briefRecord()) }));
    expect(ready).toMatchObject({ state: "shown", stale: false });
    const stale = briefViewState(args({ data: briefResponse("stale", briefRecord()) }));
    expect(stale).toMatchObject({ state: "shown", stale: true });
  });

  it("a failed generation is `failed` without a brief, and `shown` with an inline error when a brief exists", () => {
    expect(briefViewState(args({ data: briefResponse("none", null) }, { error: providerError })).state).toBe("failed");

    const shown = briefViewState(args({ data: briefResponse("stale", briefRecord()) }, { error: providerError }));
    expect(shown).toMatchObject({ state: "shown", stale: true });
    expect((shown as { inlineError?: unknown }).inlineError).toBeTruthy();

    const clean = briefViewState(args({ data: briefResponse("ready", briefRecord()) }));
    expect((clean as { inlineError?: unknown }).inlineError).toBeFalsy();
  });
});

describe("missingInputs", () => {
  it("lists inputs that were missing or empty, with their reason, in the stored order (SPEC-02 AC-18)", () => {
    const inputs = inputsWith({
      description: { status: "empty", reason: null },
      intent: { status: "missing", reason: "not_derived" },
      project_context: { status: "truncated", reason: null },
    });
    const list = missingInputs(inputs);
    expect(list.map((i) => i.input)).toEqual(["description", "intent"]);
    expect(list.find((i) => i.input === "intent")?.reason).toBe("not_derived");
  });

  it("is empty when every input was used or only truncated", () => {
    expect(missingInputs(inputsWith({ project_context: { status: "truncated" } }))).toEqual([]);
  });
});
