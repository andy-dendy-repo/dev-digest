import { describe, expect, it } from "vitest";
import { clampNow } from "./relative-time";

const now = new Date("2026-01-01T12:00:00Z");

describe("clampNow", () => {
  it("uses the timestamp as reference when it is in the future, so the label reads now", () => {
    const future = "2026-01-01T12:00:40Z";
    expect(clampNow(future, now).getTime()).toBe(Date.parse(future));
  });

  it("keeps now for a past timestamp", () => {
    expect(clampNow("2026-01-01T11:00:00Z", now)).toBe(now);
  });

  it("falls back to now for an unparseable timestamp", () => {
    expect(clampNow("not a date", now)).toBe(now);
  });
});
