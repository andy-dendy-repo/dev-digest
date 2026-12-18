/* Builders for multi-agent run data used by the Multi-Agent Review tests. */
import type { AgentColumn, FindingGroup, FindingRecord, GroupTake, MultiAgentRun } from "@devdigest/shared";

export function finding(over: Partial<FindingRecord> & { id: string }): FindingRecord {
  return {
    severity: "WARNING",
    category: "perf",
    title: `Finding ${over.id}`,
    file: "src/a.ts",
    start_line: 1,
    end_line: 1,
    rationale: `Rationale of ${over.id}`,
    suggestion: null,
    confidence: 0.8,
    kind: "finding",
    trifecta_components: null,
    evidence: null,
    review_id: "rev1",
    accepted_at: null,
    dismissed_at: null,
    ...over,
  };
}

export function column(over: Partial<AgentColumn> & { run_id: string }): AgentColumn {
  return {
    agent_id: `agent-${over.run_id}`,
    agent_name: `Agent ${over.run_id}`,
    provider: "openrouter",
    model: "m",
    status: "done",
    error: null,
    verdict: null,
    score: null,
    summary: null,
    duration_ms: 10_000,
    cost_usd: 0.01,
    findings: [],
    ...over,
  };
}

export function take(over: Partial<GroupTake> & { run_id: string }): GroupTake {
  return { agent_name: `Agent ${over.run_id}`, take: "WARNING", note: null, ...over };
}

export function group(over: Partial<FindingGroup> & { id: string }): FindingGroup {
  return {
    file: "src/a.ts",
    line: 1,
    title: `Group ${over.id}`,
    conflict: false,
    members: [],
    takes: [],
    ...over,
  };
}

export function run(over: Partial<MultiAgentRun> = {}): MultiAgentRun {
  return {
    id: "m1",
    pr_id: "p1",
    pr_number: 485,
    pr_title: "Cache tenant limits",
    repo_id: "r1",
    ran_at: "2026-12-10T10:00:00Z",
    agent_count: 0,
    failed_count: 0,
    status: "done",
    total_duration_ms: 42_000,
    total_cost_usd: 0.12,
    columns: [],
    groups: [],
    ...over,
  };
}
