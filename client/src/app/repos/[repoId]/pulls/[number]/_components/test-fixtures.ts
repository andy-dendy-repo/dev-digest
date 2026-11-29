/* Test fixtures shared by the PR-detail component tests. */
import type { FindingRecord, PrIntentRecord, ReviewRecord, RunSummary, Severity } from "@devdigest/shared";

export function finding(o: Partial<FindingRecord> & { id: string }): FindingRecord {
  return {
    severity: "WARNING" as Severity,
    category: "security",
    title: `Finding ${o.id}`,
    file: "src/config.ts",
    start_line: 11,
    end_line: 11,
    rationale: "Because.",
    suggestion: null,
    confidence: 0.9,
    kind: "finding",
    trifecta_components: null,
    evidence: null,
    review_id: "r1",
    accepted_at: null,
    dismissed_at: null,
    ...o,
  };
}

export function review(o: Partial<ReviewRecord> & { id: string }): ReviewRecord {
  return {
    pr_id: "pr-1",
    agent_id: "a1",
    agent_name: "Security Reviewer",
    run_id: `run-${o.id}`,
    kind: "review",
    verdict: "comment",
    summary: "Looks mostly fine.",
    score: 80,
    model: "deepseek/deepseek-v4-flash",
    created_at: "2026-06-11T18:44:34.000Z",
    findings: [],
    ...o,
  };
}

export function runSummary(o: Partial<RunSummary> & { run_id: string }): RunSummary {
  return {
    agent_id: "a1",
    agent_name: "Security Reviewer",
    provider: "openrouter",
    model: "deepseek/deepseek-v4-flash",
    status: "done",
    error: null,
    duration_ms: 1000,
    tokens_in: 100,
    tokens_out: 50,
    cost_usd: null,
    findings_count: 0,
    grounding: "0/0 passed",
    ran_at: "2026-06-11T18:44:34.000Z",
    score: null,
    blockers: null,
    ...o,
  };
}

export function intentRecord(o: Partial<PrIntentRecord> = {}): PrIntentRecord {
  return {
    pr_id: "pr-1",
    intent: "Add per-key rate limit overrides to the public API.",
    in_scope: ["Override table", "Limiter lookup"],
    out_of_scope: ["Billing changes"],
    confidence: "high",
    sources: [
      { id: "doc-1", kind: "repo_doc", ref: "specs/rate-limit.md", status: "used", chars: 900 },
      { id: "issue-1", kind: "issue", ref: "https://github.com/acme/api/issues/7", title: "Rate limits", status: "truncated", chars: 3000 },
      { id: "doc-2", kind: "web_doc", ref: "https://wiki.example.com/plan", status: "unavailable", chars: 0, reason: "requires auth" },
    ],
    missing_context: [{ ref: "https://wiki.example.com/plan", reason: "requires auth" }],
    notes: null,
    head_sha: "abc123",
    provider: "openrouter",
    model: "deepseek/deepseek-v4-flash",
    tokens_in: 100,
    tokens_out: 50,
    cost_usd: null,
    derived_at: "2026-06-11T18:44:34.000Z",
    ...o,
  };
}
