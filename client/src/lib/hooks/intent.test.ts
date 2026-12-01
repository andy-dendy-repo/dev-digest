import { describe, it, expect } from "vitest";
import { prIntentOptions } from "./intent";

type IntervalFn = (query: { state: { data: { status: string } | undefined } }) => unknown;

function intervalFor(status: string | undefined): unknown {
  const interval = prIntentOptions("pr-1").refetchInterval as unknown as IntervalFn;
  return interval({ state: { data: status ? { status } : undefined } });
}

describe("prIntentOptions polling", () => {
  it("polls every 2 s while deriving and stops in every other state", () => {
    expect(intervalFor("deriving")).toBe(2000);
    expect(intervalFor("ready")).toBe(false);
    expect(intervalFor("stale")).toBe(false);
    expect(intervalFor("failed")).toBe(false);
    expect(intervalFor(undefined)).toBe(false);
  });
});
