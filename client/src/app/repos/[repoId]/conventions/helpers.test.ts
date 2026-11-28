import { describe, it, expect } from "vitest";
import { acceptedIds, confidenceColor, evidenceLabel, evidenceUrl } from "./helpers";

const ev = { evidence_path: "src/lib/redis.ts", evidence_start_line: 1, evidence_end_line: 9 };

describe("conventions helpers", () => {
  it("labels evidence as path:lines", () => {
    expect(evidenceLabel(ev)).toBe("src/lib/redis.ts:1-9");
    expect(evidenceLabel({ ...ev, evidence_end_line: 1 })).toBe("src/lib/redis.ts:1");
    expect(evidenceLabel({ ...ev, evidence_start_line: null })).toBe("src/lib/redis.ts");
  });

  it("links evidence to the file on the default branch, or nothing without a repo", () => {
    expect(evidenceUrl(ev, { full_name: "acme/payments-api", default_branch: "main" })).toBe(
      "https://github.com/acme/payments-api/blob/main/src/lib/redis.ts#L1-L9",
    );
    expect(evidenceUrl(ev, undefined)).toBeUndefined();
  });

  it("colours confidence like ConfidenceNum and picks accepted ids", () => {
    expect(confidenceColor(0.91)).toBe("var(--ok)");
    expect(confidenceColor(0.78)).toBe("var(--warn)");
    expect(confidenceColor(0.4)).toBe("var(--text-muted)");
    expect(
      acceptedIds([
        { id: "a", status: "accepted" },
        { id: "b", status: "rejected" },
      ] as never),
    ).toEqual(["a"]);
  });
});
