import { describe, it, expect } from 'vitest';
import * as shared from '@devdigest/shared';
import {
  AgentEstimate,
  EvalCaseFromFindingResponse,
  LearnFindingResponse,
  MultiAgentRun,
  MultiAgentRunSummary,
  ReviewRunResponse,
  RunRequest,
} from '@devdigest/shared';

/**
 * SPEC-03 T1 (AC-1, AC-15, AC-16, AC-19, AC-21, AC-31, AC-33, AC-34): the shared
 * contracts of multi-agent review.
 */

const uuid = (i: number) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`;
const ids = (n: number) => Array.from({ length: n }, (_, i) => uuid(i));

describe('RunRequest.agentIds', () => {
  it('rejects an empty list, an empty id and 21 ids; accepts 1 and 20', () => {
    expect(RunRequest.safeParse({ agentIds: [] }).success).toBe(false);
    expect(RunRequest.safeParse({ agentIds: [''] }).success).toBe(false);
    expect(RunRequest.safeParse({ agentIds: ids(21) }).success).toBe(false);
    expect(RunRequest.safeParse({ agentIds: ids(20) }).success).toBe(true);
    expect(RunRequest.safeParse({ agentIds: ids(1) }).success).toBe(true);
    // still optional, and the old fields keep working
    expect(RunRequest.safeParse({ all: true }).success).toBe(true);
    expect(RunRequest.safeParse({ agentId: uuid(1) }).success).toBe(true);
  });

  it('agentIds and agentId are uuid-only (F3/F5)', () => {
    expect(RunRequest.safeParse({ agentIds: ['not-a-uuid'] }).success).toBe(false);
    expect(RunRequest.safeParse({ agentIds: [uuid(1), 'nope'] }).success).toBe(false);
    expect(RunRequest.safeParse({ agentIds: [uuid(1), uuid(2)] }).success).toBe(true);
    expect(RunRequest.safeParse({ agentId: 'x' }).success).toBe(false);
    expect(RunRequest.safeParse({ agentId: uuid(1) }).success).toBe(true);
  });
});

describe('ReviewRunResponse', () => {
  const base = { pr_id: 'pr-1', runs: [], reviews: [] };

  it('requires multi_agent_run_id, which may be null', () => {
    expect(ReviewRunResponse.safeParse(base).success).toBe(false);
    expect(ReviewRunResponse.safeParse({ ...base, multi_agent_run_id: null }).success).toBe(true);
    expect(ReviewRunResponse.safeParse({ ...base, multi_agent_run_id: 'ma-1' }).success).toBe(true);
  });
});

describe('MultiAgentRun', () => {
  const finding = {
    id: 'f-1',
    severity: 'CRITICAL',
    category: 'security',
    title: 'Hardcoded key',
    file: 'src/a.ts',
    start_line: 3,
    end_line: 4,
    rationale: 'why',
    confidence: 0.9,
    kind: 'finding',
    review_id: 'rev-1',
    accepted_at: null,
    dismissed_at: null,
  };
  const column = (over: Record<string, unknown>) => ({
    run_id: 'run-1',
    agent_id: 'agent-1',
    agent_name: 'Security',
    provider: 'openai',
    model: 'gpt-4.1',
    status: 'done',
    error: null,
    verdict: 'request_changes',
    score: 65,
    summary: 's',
    duration_ms: 1200,
    cost_usd: 0.01,
    findings: [finding],
    ...over,
  });
  const run = {
    id: 'ma-1',
    pr_id: 'pr-1',
    pr_number: 482,
    pr_title: 'Add rate limiting',
    repo_id: 'repo-1',
    ran_at: '2026-12-18T10:00:00.000Z',
    agent_count: 2,
    failed_count: 0,
    status: 'done',
    total_duration_ms: 1200,
    total_cost_usd: 0.01,
    columns: [
      column({}),
      column({
        run_id: 'run-2',
        agent_id: null,
        agent_name: null,
        status: 'cancelled',
        verdict: null,
        score: null,
        summary: null,
        duration_ms: null,
        cost_usd: null,
        findings: [],
      }),
    ],
    groups: [
      {
        id: 'f-1',
        file: 'src/a.ts',
        line: 3,
        title: 'Hardcoded key',
        conflict: false,
        members: [{ finding_id: 'f-1', run_id: 'run-1', agent_id: 'agent-1' }],
        takes: [
          { run_id: 'run-1', agent_name: 'Security', take: 'CRITICAL', note: 'Hardcoded key' },
          { run_id: 'run-2', agent_name: null, take: 'no_result', note: null },
          { run_id: 'run-3', agent_name: 'Perf', take: 'did_not_flag', note: null },
        ],
      },
    ],
  };

  it('parses a run with a cancelled column, a deleted agent and no_result / did_not_flag takes', () => {
    expect(MultiAgentRun.safeParse(run).success).toBe(true);
  });

  it('rejects an unknown column status, an unknown take and a "failed" run status', () => {
    expect(MultiAgentRun.safeParse({ ...run, columns: [column({ status: 'weird' })] }).success).toBe(false);
    const badTake = structuredClone(run);
    badTake.groups[0]!.takes[0]!.take = 'MAJOR';
    expect(MultiAgentRun.safeParse(badTake).success).toBe(false);
    // the parent only knows running | done; failures are counted separately
    expect(MultiAgentRun.safeParse({ ...run, status: 'failed' }).success).toBe(false);
  });

  it('summary allows null totals and rejects fractional counts', () => {
    const { columns: _c, groups: _g, ...summary } = run;
    expect(
      MultiAgentRunSummary.safeParse({ ...summary, total_duration_ms: null, total_cost_usd: null }).success,
    ).toBe(true);
    expect(MultiAgentRunSummary.safeParse({ ...summary, agent_count: 1.5 }).success).toBe(false);
  });
});

describe('estimate and capture responses', () => {
  it('AgentEstimate takes null averages (no runs); responses need their id and created flag', () => {
    expect(
      AgentEstimate.safeParse({ agent_id: 'a', runs: 0, avg_duration_ms: null, avg_cost_usd: null }).success,
    ).toBe(true);
    expect(AgentEstimate.safeParse({ agent_id: 'a', runs: 0 }).success).toBe(false);
    expect(LearnFindingResponse.safeParse({ memory_id: 'm', created: false }).success).toBe(true);
    expect(LearnFindingResponse.safeParse({ memory_id: 'm' }).success).toBe(false);
    expect(EvalCaseFromFindingResponse.safeParse({ eval_case_id: 'e', created: true }).success).toBe(true);
    expect(EvalCaseFromFindingResponse.safeParse({ created: true }).success).toBe(false);
  });

  it('the superseded contracts are no longer exported', () => {
    for (const name of ['AgentColumnFinding', 'ConflictTake', 'Conflict']) {
      expect(name in shared).toBe(false);
    }
  });
});
