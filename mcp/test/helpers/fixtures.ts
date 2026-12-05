/**
 * API-shaped fixtures. Field names match the server's snake_case contracts, so
 * a rename there fails these tests rather than silently changing output.
 */

export const REPO_ID = '11111111-1111-4111-8111-111111111111';
export const PR_ID = '22222222-2222-4222-8222-222222222222';
export const RUN_ID = '33333333-3333-4333-8333-333333333333';
export const AGENT_ID = '44444444-4444-4444-8444-444444444444';

export const repos = [
  { id: REPO_ID, full_name: 'acme/payments-api', default_branch: 'main' },
  { id: '55555555-5555-4555-8555-555555555555', full_name: 'acme/billing-ui', default_branch: 'main' },
];

export const pull = { id: PR_ID, number: 482, title: 'Add idempotency keys', status: 'open' };

export const agents = [
  {
    id: AGENT_ID,
    name: 'Security Reviewer',
    description: 'Looks for injection, authz and secret-handling mistakes.',
    model: 'claude-opus-5',
    enabled: true,
    skill_count: 3,
    // Fields the tool must never surface:
    system_prompt: 'SECRET PROMPT: you are a security reviewer. '.repeat(50),
    provider: 'anthropic',
    strategy: 'single-pass',
    ci_fail_on: 'CRITICAL',
  },
  {
    id: '66666666-6666-4666-8666-666666666666',
    name: 'Performance Reviewer',
    description: 'Flags N+1 queries and accidental O(n^2).',
    model: 'claude-sonnet-5',
    enabled: false,
    skill_count: null,
    system_prompt: 'SECRET PROMPT: performance.',
  },
];

export function finding(over: Partial<Record<string, unknown>> = {}): Record<string, unknown> {
  return {
    id: '77777777-7777-4777-8777-777777777777',
    severity: 'WARNING',
    category: 'bug',
    title: 'Unchecked array index',
    file: 'src/app.ts',
    start_line: 42,
    end_line: 48,
    rationale: 'The index comes from user input and is not bounds-checked.',
    suggestion: 'Validate the index before use.',
    confidence: 0.8,
    scope: 'diff',
    dismissed_at: null,
    ...over,
  };
}

export function review(over: Partial<Record<string, unknown>> = {}): Record<string, unknown> {
  return {
    id: '88888888-8888-4888-8888-888888888888',
    run_id: RUN_ID,
    agent_name: 'Security Reviewer',
    verdict: 'request_changes',
    summary: 'Two issues worth fixing before merge.',
    score: 72,
    findings: [finding()],
    ...over,
  };
}

export function runSummary(over: Partial<Record<string, unknown>> = {}): Record<string, unknown> {
  return {
    run_id: RUN_ID,
    agent_name: 'Security Reviewer',
    status: 'done',
    error: null,
    score: 72,
    blockers: 0,
    findings_count: 1,
    duration_ms: 41_000,
    cost_usd: 0.12,
    ...over,
  };
}

export const conventionsView = {
  last_scan_at: '2026-11-30T10:00:00.000Z',
  candidates: [
    {
      id: 'c1',
      rule: 'Repositories return domain records, never Drizzle rows.',
      evidence_path: 'server/src/modules/pulls/repository.ts',
      confidence: 0.91,
      status: 'accepted',
      evidence_snippet: 'x'.repeat(2_000),
    },
    {
      id: 'c2',
      rule: 'Every route declares a response schema.',
      evidence_path: 'server/src/modules/reviews/routes.ts',
      confidence: 0.84,
      status: 'accepted',
      evidence_snippet: 'y'.repeat(2_000),
    },
    {
      id: 'c3',
      rule: 'Prefer default exports for components.',
      evidence_path: 'client/src/components/Foo.tsx',
      confidence: 0.4,
      status: 'rejected',
      evidence_snippet: 'z'.repeat(2_000),
    },
    {
      id: 'c4',
      rule: 'Tests live next to the module they cover.',
      evidence_path: 'server/test/pulls-service.test.ts',
      confidence: 0.6,
      status: 'pending',
      evidence_snippet: 'w'.repeat(2_000),
    },
  ],
};

/** `GET /pulls/:id/blast` body: one symbol with callers, one without. */
export function blastRadius(over: Partial<Record<string, unknown>> = {}): Record<string, unknown> {
  return {
    changed_symbols: [
      { name: 'rateLimit', file: 'src/middleware/ratelimit.ts', kind: 'function' },
      { name: 'bucketKey', file: 'src/middleware/ratelimit.ts', kind: 'function' },
    ],
    downstream: [
      {
        symbol: 'rateLimit',
        callers: [
          { name: 'publicRouter', file: 'src/api/public/index.ts', line: 23 },
          { name: 'webhookHandler', file: 'src/api/public/webhooks.ts', line: 45 },
        ],
        endpoints_affected: ['GET /api/public/items', 'POST /api/public/webhooks'],
        crons_affected: ['job:reset-rate-buckets'],
        rank: 0.42,
        truncated: false,
      },
    ],
    summary: '2 changed symbols · 2 callers · 2 endpoints · 1 cron',
    degraded: false,
    reason: null,
    indexed_sha: 'abc1234',
    limits: { max_callers_per_symbol: 20, bfs_depth: 2 },
    ...over,
  };
}
