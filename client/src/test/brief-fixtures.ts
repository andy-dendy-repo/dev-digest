/* Fixtures for the PR Brief UI tests (SPEC-02). Built from the shared contracts. */
import type { BriefInput, PrBriefRecord, PrBriefResponse } from "@devdigest/shared";

/** Changed files of the fixture PR; `src/api/public/index.ts` is a blast-radius caller, not changed. */
export const CHANGED_PATHS = ["src/config.ts", "src/limiter.ts"];

const ALL_USED: BriefInput[] = (
  ["title", "description", "linked_issue", "intent", "blast_radius", "diff_stats", "project_context"] as const
).map((input) => ({ input, status: "used", reason: null, tokens: 100 }));

export function briefRecord(o: Partial<PrBriefRecord> = {}): PrBriefRecord {
  return {
    summary: "Adds per-key rate limit overrides so partners stop hitting the shared cap.",
    intent: { intent: "Per-key overrides", in_scope: ["Override table"], out_of_scope: [] },
    blast: null,
    risks: {
      risks: [
        {
          kind: "security",
          title: "Override table readable without auth",
          explanation: "The new endpoint skips the **admin** guard <b>entirely</b>.",
          severity: "high",
          file_refs: ["src/config.ts:11"],
        },
        {
          kind: "perf",
          title: "Limiter lookup adds a query per request",
          explanation: "Each request now hits the override table.",
          severity: "medium",
          file_refs: ["src/limiter.ts"],
        },
        {
          kind: "compat",
          title: "Public list endpoint changes its cap",
          explanation: "Callers of publicList see the new limits.",
          severity: "low",
          file_refs: ["src/api/public/index.ts:23-30"],
        },
      ],
    },
    review_focus: [
      { file: "src/config.ts", line: 11, reason: "Override table is read here first" },
      { file: "src/limiter.ts", line: 42, reason: "Lookup falls back to the shared cap" },
    ],
    head_sha: "abc123",
    generated_at: "2026-12-10T10:00:00.000Z",
    provider: "openai",
    model: "gpt-4.1",
    tokens_in: 8210,
    tokens_out: 1290,
    cost_usd: 0.014,
    inputs: ALL_USED,
    spec_paths: [],
    dropped: { risks: 0, risk_refs: 0, review_focus: 0 },
    ...o,
  };
}

export function briefResponse(status: PrBriefResponse["status"], brief: PrBriefRecord | null): PrBriefResponse {
  return { status, brief };
}

/** `ALL_USED` with the given inputs replaced. */
export function inputsWith(over: Partial<Record<BriefInput["input"], Partial<BriefInput>>>): BriefInput[] {
  return ALL_USED.map((i) => ({ ...i, ...(over[i.input] ?? {}) }));
}
