import { describe, it, expect } from "vitest";
import { briefRecord, briefResponse } from "@/test/brief-fixtures";
import { overviewLayout } from "./helpers";

describe("overviewLayout", () => {
  it("generating wins over a stored brief, a pending POST counts, and no brief is plain", () => {
    expect(overviewLayout(briefResponse("generating", null), false)).toBe("generating");
    expect(overviewLayout(briefResponse("generating", briefRecord()), false)).toBe("generating");
    expect(overviewLayout(briefResponse("none", null), true)).toBe("generating");
    expect(overviewLayout(briefResponse("ready", briefRecord()), false)).toBe("brief");
    expect(overviewLayout(briefResponse("stale", briefRecord()), false)).toBe("brief");
    expect(overviewLayout(briefResponse("none", null), false)).toBe("plain");
    expect(overviewLayout(undefined, false)).toBe("plain");
  });
});
