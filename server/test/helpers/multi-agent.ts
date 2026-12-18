import * as t from '../../src/db/schema.js';
import type { PgFixture } from './pg.js';

type Db = PgFixture['handle']['db'];

/** Row builders for the multi-agent DB tests. Each returns the inserted row. */

let seq = 0;
const next = () => ++seq;

export async function insertWorkspace(db: Db, name = `ws-${next()}`) {
  const [row] = await db.insert(t.workspaces).values({ name }).returning();
  return row!;
}

export async function insertRepoAndPr(db: Db, workspaceId: string, over: { number?: number; title?: string } = {}) {
  const n = next();
  const [repo] = await db
    .insert(t.repos)
    .values({ workspaceId, owner: 'acme', name: `repo-${n}`, fullName: `acme/repo-${n}` })
    .returning();
  const [pr] = await db
    .insert(t.pullRequests)
    .values({
      workspaceId,
      repoId: repo!.id,
      number: over.number ?? 100 + n,
      title: over.title ?? `PR ${n}`,
      author: 'dev',
      branch: 'feat/x',
      base: 'main',
      headSha: `sha${n}`,
      additions: 1,
      deletions: 0,
      filesCount: 1,
      status: 'needs_review',
    })
    .returning();
  return { repo: repo!, pr: pr! };
}

export async function insertPrInRepo(db: Db, workspaceId: string, repoId: string, number: number, title = `PR ${number}`) {
  const [pr] = await db
    .insert(t.pullRequests)
    .values({
      workspaceId,
      repoId,
      number,
      title,
      author: 'dev',
      branch: 'feat/x',
      base: 'main',
      headSha: `sha-${number}`,
      additions: 1,
      deletions: 0,
      filesCount: 1,
      status: 'needs_review',
    })
    .returning();
  return pr!;
}

export async function insertAgent(db: Db, workspaceId: string, name: string) {
  const [row] = await db
    .insert(t.agents)
    .values({ workspaceId, name, provider: 'openai', model: 'gpt-4.1', systemPrompt: 'review' })
    .returning();
  return row!;
}

export async function insertParent(db: Db, workspaceId: string, prId: string, ranAt?: Date) {
  const [row] = await db
    .insert(t.multiAgentRuns)
    .values({ workspaceId, prId, ...(ranAt ? { ranAt } : {}) })
    .returning();
  return row!;
}

export interface RunOpts {
  workspaceId: string;
  agentId: string | null;
  prId: string;
  parentId?: string | null;
  status?: string | null;
  durationMs?: number | null;
  costUsd?: number | null;
  score?: number | null;
  error?: string | null;
  ranAt?: Date;
}

export async function insertRun(db: Db, o: RunOpts) {
  const [row] = await db
    .insert(t.agentRuns)
    .values({
      workspaceId: o.workspaceId,
      agentId: o.agentId,
      prId: o.prId,
      multiAgentRunId: o.parentId ?? null,
      provider: 'openai',
      model: 'gpt-4.1',
      status: o.status === undefined ? 'done' : o.status,
      durationMs: o.durationMs ?? null,
      costUsd: o.costUsd ?? null,
      score: o.score ?? null,
      error: o.error ?? null,
      ...(o.ranAt ? { ranAt: o.ranAt } : {}),
    })
    .returning();
  return row!;
}

export interface FindingSeed {
  severity?: 'CRITICAL' | 'WARNING' | 'SUGGESTION';
  category?: string;
  title?: string;
  file?: string;
  startLine?: number;
  endLine?: number;
  rationale?: string;
  suggestion?: string | null;
}

/** A `kind='review'` review for a run, with its findings (returned in input order). */
export async function insertReviewWithFindings(
  db: Db,
  o: { workspaceId: string; prId: string; agentId: string | null; runId: string; findings: FindingSeed[] },
) {
  const [review] = await db
    .insert(t.reviews)
    .values({
      workspaceId: o.workspaceId,
      prId: o.prId,
      agentId: o.agentId,
      runId: o.runId,
      kind: 'review',
      verdict: 'comment',
      summary: 'summary',
      score: 80,
      model: 'gpt-4.1',
    })
    .returning();
  const rows = [];
  for (const f of o.findings) {
    const [row] = await db
      .insert(t.findings)
      .values({
        reviewId: review!.id,
        file: f.file ?? 'src/a.ts',
        startLine: f.startLine ?? 10,
        endLine: f.endLine ?? f.startLine ?? 10,
        severity: f.severity ?? 'WARNING',
        category: f.category ?? 'bug',
        title: f.title ?? 'A finding',
        rationale: f.rationale ?? 'because',
        suggestion: f.suggestion === undefined ? 'fix it' : f.suggestion,
        confidence: 0.9,
      })
      .returning();
    rows.push(row!);
  }
  return { review: review!, findings: rows };
}
