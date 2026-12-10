import { describe, it, expect } from "vitest";
import { formatWhen } from "./helpers";

describe("formatWhen", () => {
  it("keeps an unparseable timestamp as is", () => {
    expect(formatWhen("not a date")).toBe("not a date");
  });
});
