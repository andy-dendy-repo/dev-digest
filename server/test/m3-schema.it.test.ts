import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import type { Finding, PrDetail } from '@devdigest/shared';
import { startPg, dockerAvailable, type PgFixture } from './helpers/pg.js';
import { seed } from '../src/db/seed.js';
import * as t from '../src/db/schema.js';
import { ReviewRepository } from '../src/modules/reviews/repository.js';
import { DrizzlePullsRepository } from '../src/modules/pulls/repository.js';

const hasDocker = await dockerAvailable();
const d = hasDocker ? describe : describe.skip;

const finding = (over: Partial<Finding> = {}): Finding => ({
  id: 'f1',
  severity: 'CRITICAL',
  category: 'security',
  title: 'Auth bypass',
  file: 'src/auth.ts',
  start_line: 1,
  end_line: 2,
  rationale: 'r',
  confidence: 0.9,
  ...over,
});

/** M3 Step 2 — migration 0015: pr_intent provenance columns, findings.scope, pull_requests.linked_refs. */
d('M3 schema (Testcontainers pg)', () => {
  let pg: PgFixture;
  let workspaceId: string;
  let prId: string;

  beforeAll(async () => {
    pg = await startPg();
    await seed(pg.handle.db);
    const [ws] = await pg.handle.db.select().from(t.workspaces);
    workspaceId = ws!.id;
    const [pr] = await pg.handle.db.select().from(t.pullRequests);
    prId = pr!.id;
  });
  afterAll(async () => {
    await pg?.stop();
  });

  async function columns(table: string): Promise<string[]> {
    const rows = await pg.handle.db.execute(
      sql`SELECT column_name FROM information_schema.columns WHERE table_name = ${table}`,
    );
    return (rows as unknown as { column_name: string }[]).map((r) => r.column_name);
  }

  it('adds the new columns', async () => {
    expect(await columns('pr_intent')).toEqual(
      expect.arrayContaining([
        'intent', 'in_scope', 'out_of_scope', 'confidence', 'sources', 'missing_context', 'notes',
        'head_sha', 'provider', 'model', 'tokens_in', 'tokens_out', 'cost_usd', 'status', 'error', 'derived_at',
      ]),
    );
    expect(await columns('findings')).toContain('scope');
    expect(await columns('pull_requests')).toContain('linked_refs');
  });

  it('CHECKs reject pr_intent.status="x" and findings.scope="maybe"', async () => {
    const [other] = await pg.handle.db.select().from(t.pullRequests).limit(1);
    // Satisfy ready/failed/confidence checks so only the status CHECK can fire.
    await expect(
      pg.handle.db.insert(t.prIntent).values({
        prId: other!.id, intent: 'i', headSha: 's', confidence: 'high', error: 'e', status: 'x' as never,
      }),
    ).rejects.toMatchObject({ cause: { code: '23514', constraint_name: 'pr_intent_status_check' } });

    const review = await new ReviewRepository(pg.handle.db).insertReview({
      workspaceId, prId, agentId: null, runId: null, kind: 'review', verdict: null, summary: null, score: null, model: null,
    });
    await expect(
      pg.handle.db.insert(t.findings).values({
        reviewId: review.id, file: 'a', startLine: 1, endLine: 1, severity: 'CRITICAL', category: 'bug',
        title: 't', rationale: 'r', confidence: 1, scope: 'maybe' as never,
      }),
    ).rejects.toMatchObject({ cause: { code: '23514', constraint_name: 'findings_scope_check' } });
  });

  it('pr_intent row CHECKs: ready needs intent, failed needs error; a valid failed row is accepted', async () => {
    // Rejected inserts leave nothing behind, so one PR serves every case; clear any seeded row first.
    await pg.handle.db.delete(t.prIntent).where(eq(t.prIntent.prId, prId));
    const [a, b, c] = [prId, prId, prId];

    await expect(
      pg.handle.db.insert(t.prIntent).values({
        prId: a!, intent: null, headSha: 's', confidence: 'high', status: 'ready',
      }),
    ).rejects.toMatchObject({ cause: { code: '23514', constraint_name: 'pr_intent_ready_check' } });

    await expect(
      pg.handle.db.insert(t.prIntent).values({
        prId: b!, intent: null, headSha: 's', status: 'failed', error: null,
      }),
    ).rejects.toMatchObject({ cause: { code: '23514', constraint_name: 'pr_intent_failed_check' } });

    await pg.handle.db.insert(t.prIntent).values({
      prId: c!, intent: null, headSha: 's', status: 'failed', error: 'boom',
    });
    const [row] = await pg.handle.db.select().from(t.prIntent).where(eq(t.prIntent.prId, c!));
    expect(row).toMatchObject({ status: 'failed', intent: null, error: 'boom' });
  });

  it('pull_requests_linked_refs_check rejects a non-array linked_refs', async () => {
    await expect(
      pg.handle.db.update(t.pullRequests).set({ linkedRefs: sql`'{}'::jsonb` as never }).where(eq(t.pullRequests.id, prId)),
    ).rejects.toMatchObject({ cause: { code: '23514', constraint_name: 'pull_requests_linked_refs_check' } });
  });

  it('pull_requests.linked_refs defaults to []', async () => {
    const [row] = await pg.handle.db.select().from(t.pullRequests).where(eq(t.pullRequests.id, prId));
    expect(row!.linkedRefs).toEqual([]);
  });

  it('a finding with scope "out" round-trips insertFindings → reviewsForPull; no scope stays null', async () => {
    const repo = new ReviewRepository(pg.handle.db);
    const review = await repo.insertReview({
      workspaceId, prId, agentId: null, runId: null, kind: 'review', verdict: 'comment', summary: 's', score: 50, model: 'm',
    });
    await repo.insertFindings(review.id, [finding({ scope: 'out' }), finding({ id: 'f2', title: 'No scope' })]);

    const reviews = await repo.reviewsForPull(prId);
    const mine = reviews.find((r) => r.id === review.id)!;
    const byTitle = Object.fromEntries(mine.findings.map((f) => [f.title, f.scope]));
    expect(byTitle).toEqual({ 'Auth bypass': 'out', 'No scope': null });
  });

  it('replaceDetail stores linked_refs', async () => {
    const pulls = new DrizzlePullsRepository(pg.handle.db);
    const refs = [{ owner: 'acme', repo: 'api', number: 3 }];
    const detail: PrDetail = {
      number: 1, title: 't', author: 'a', branch: 'b', base: 'main', head_sha: 's',
      additions: 0, deletions: 0, files_count: 0, status: 'open', files: [], commits: [], linked_refs: refs,
    };
    await pulls.replaceDetail(prId, detail);
    const [row] = await pg.handle.db.select().from(t.pullRequests).where(eq(t.pullRequests.id, prId));
    expect(row!.linkedRefs).toEqual(refs);
  });
});
