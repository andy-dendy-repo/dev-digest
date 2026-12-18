/**
 * Multi-agent demo data: PR #485 ("Cache tenant limits in Redis") with one finished multi-agent
 * run of three agents (General, Performance, Security). Each child run is `done` with a duration,
 * cost, score, a `kind='review'` review and findings. The findings give one agreeing group
 * (all three agents flag tenant-cache.ts:24 as WARNING/perf), one conflict group (Security
 * CRITICAL vs Performance WARNING on the same line; General did not flag it) and a lone General
 * SUGGESTION (a group is a conflict when severities differ or any agent did not flag it). The runs also
 * feed the agent picker's estimates. Idempotent: everything is created once, in one transaction,
 * behind a PR-number guard.
 */
import { and, eq } from 'drizzle-orm';
import type { Db } from './client.js';
import * as t from './schema.js';

export const PR_485_NUMBER = 485;
export const PR_485_HEAD_SHA = 'd4e5f6a7b8c9';
export const PR_485_TITLE = 'Cache tenant limits in Redis';

const PR_485_BODY = [
  'Tenant rate limits are now cached in Redis instead of being read from Postgres on every request.',
  '',
  '- new `TenantLimitCache` with a read-through `get`',
  '- the limiter middleware uses it',
].join('\n');

interface SeedFinding {
  file: string;
  line: number;
  severity: 'CRITICAL' | 'WARNING' | 'SUGGESTION';
  category: string;
  title: string;
  rationale: string;
  suggestion: string;
  confidence: number;
}

interface SeedChild {
  agentName: string;
  durationMs: number;
  costUsd: number;
  score: number;
  verdict: 'approve' | 'request_changes';
  summary: string;
  findings: SeedFinding[];
}

const CACHE_FILE = 'src/limits/tenant-cache.ts';
const LIMITER_FILE = 'src/middleware/ratelimit.ts';

const CHILDREN: SeedChild[] = [
  {
    agentName: 'General Reviewer',
    durationMs: 41_000,
    costUsd: 0.0214,
    score: 78,
    verdict: 'approve',
    summary: 'The cache is straightforward; a cold start can stampede Postgres and the key helper deserves a test.',
    findings: [
      {
        file: CACHE_FILE,
        line: 24,
        severity: 'WARNING',
        category: 'perf',
        title: 'Cache miss stampede on cold start',
        rationale: 'Concurrent requests for the same tenant all miss and all query Postgres.',
        suggestion: 'Coalesce concurrent loads per tenant key.',
        confidence: 0.82,
      },
      {
        file: 'src/limits/keys.ts',
        line: 9,
        severity: 'SUGGESTION',
        category: 'style',
        title: 'Name the key prefix constant',
        rationale: 'The `tenant-limits:` prefix is repeated as a literal in two places.',
        suggestion: 'Export a `KEY_PREFIX` constant.',
        confidence: 0.66,
      },
    ],
  },
  {
    agentName: 'Performance Reviewer',
    durationMs: 52_000,
    costUsd: 0.0268,
    score: 70,
    verdict: 'request_changes',
    summary: 'A miss storm and an unbounded cache lifetime will hurt under load.',
    findings: [
      {
        file: CACHE_FILE,
        line: 24,
        severity: 'WARNING',
        category: 'perf',
        title: 'Stampede on cache miss',
        rationale: 'Every concurrent miss hits the database before the first load fills the key.',
        suggestion: 'Use a single in-flight promise per tenant.',
        confidence: 0.88,
      },
      {
        file: LIMITER_FILE,
        line: 58,
        severity: 'WARNING',
        category: 'perf',
        title: 'Tenant limit cached without expiry',
        rationale: 'A changed limit stays stale in Redis for as long as the key lives.',
        suggestion: 'Set a short TTL on the key.',
        confidence: 0.79,
      },
    ],
  },
  {
    agentName: 'Security Reviewer',
    durationMs: 47_000,
    costUsd: 0.0231,
    score: 48,
    verdict: 'request_changes',
    summary: 'Tenant limits are cached without expiry, so a downgraded tenant keeps its old quota.',
    findings: [
      {
        file: CACHE_FILE,
        line: 24,
        severity: 'WARNING',
        category: 'perf',
        title: 'Cold-start cache stampede on tenant limits',
        rationale: 'A burst of misses can exhaust database connections and starve the limiter itself.',
        suggestion: 'Load each tenant key once and let concurrent callers wait for it.',
        confidence: 0.74,
      },
      {
        file: LIMITER_FILE,
        line: 58,
        severity: 'CRITICAL',
        category: 'security',
        title: 'Tenant limit cached without expiry or invalidation',
        rationale: 'A revoked or downgraded tenant keeps the old, higher quota indefinitely.',
        suggestion: 'Add a TTL and invalidate the key when limits change.',
        confidence: 0.9,
      },
    ],
  },
];

/** Seeds PR #485 and its multi-agent run once; the agents must already exist. */
export async function seedMultiAgentDemo(
  db: Db,
  { workspaceId, repoId }: { workspaceId: string; repoId: string },
): Promise<void> {
  await db.transaction(async (tx) => {
    const [existing] = await tx
      .select({ id: t.pullRequests.id })
      .from(t.pullRequests)
      .where(and(eq(t.pullRequests.repoId, repoId), eq(t.pullRequests.number, PR_485_NUMBER)));
    if (existing) return;

    const agentIds = new Map<string, string>();
    for (const c of CHILDREN) {
      const [agent] = await tx
        .select({ id: t.agents.id })
        .from(t.agents)
        .where(and(eq(t.agents.workspaceId, workspaceId), eq(t.agents.name, c.agentName)));
      if (!agent) throw new Error(`seed-multi-agent: agent "${c.agentName}" not found`);
      agentIds.set(c.agentName, agent.id);
    }

    const [pr] = await tx
      .insert(t.pullRequests)
      .values({
        workspaceId,
        repoId,
        number: PR_485_NUMBER,
        title: PR_485_TITLE,
        author: 'jonas.weber',
        branch: 'feat/tenant-limit-cache',
        base: 'main',
        headSha: PR_485_HEAD_SHA,
        additions: 96,
        deletions: 14,
        filesCount: 3,
        status: 'needs_review',
        body: PR_485_BODY,
      })
      .returning();
    if (!pr) throw new Error('seed-multi-agent: PR #485 insert returned no row');

    await tx.insert(t.prFiles).values([
      { prId: pr.id, path: CACHE_FILE, additions: 62, deletions: 0 },
      { prId: pr.id, path: LIMITER_FILE, additions: 28, deletions: 14 },
      { prId: pr.id, path: 'src/limits/keys.ts', additions: 6, deletions: 0 },
    ]);
    await tx.insert(t.prCommits).values({
      prId: pr.id,
      sha: PR_485_HEAD_SHA,
      message: PR_485_TITLE,
      author: 'jonas.weber',
    });

    const [parent] = await tx
      .insert(t.multiAgentRuns)
      .values({ workspaceId, prId: pr.id })
      .returning({ id: t.multiAgentRuns.id });
    if (!parent) throw new Error('seed-multi-agent: multi_agent_runs insert returned no row');

    for (const c of CHILDREN) {
      const agentId = agentIds.get(c.agentName)!;
      const [run] = await tx
        .insert(t.agentRuns)
        .values({
          workspaceId,
          agentId,
          prId: pr.id,
          provider: 'openrouter',
          model: 'deepseek/deepseek-v4-flash',
          durationMs: c.durationMs,
          costUsd: c.costUsd,
          status: 'done',
          findingsCount: c.findings.length,
          score: c.score,
          multiAgentRunId: parent.id,
        })
        .returning({ id: t.agentRuns.id });
      if (!run) throw new Error('seed-multi-agent: agent_runs insert returned no row');

      const [review] = await tx
        .insert(t.reviews)
        .values({
          workspaceId,
          prId: pr.id,
          agentId,
          runId: run.id,
          kind: 'review',
          verdict: c.verdict,
          summary: c.summary,
          score: c.score,
          model: 'seed',
        })
        .returning({ id: t.reviews.id });
      if (!review) throw new Error('seed-multi-agent: review insert returned no row');

      await tx.insert(t.findings).values(
        c.findings.map((f) => ({
          reviewId: review.id,
          file: f.file,
          startLine: f.line,
          endLine: f.line,
          severity: f.severity,
          category: f.category,
          title: f.title,
          rationale: f.rationale,
          suggestion: f.suggestion,
          confidence: f.confidence,
        })),
      );
    }
  });
}
