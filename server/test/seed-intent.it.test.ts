import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { PrIntentRecord, PrIntentResponse } from '@devdigest/shared';
import { startPg, dockerAvailable, type PgFixture } from './helpers/pg.js';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/platform/config.js';
import { seed } from '../src/db/seed.js';
import { MockDocFetcher, MockEmbedder, MockGitClient, MockGitHubClient, MockLLMProvider } from '../src/adapters/mocks.js';
import * as t from '../src/db/schema.js';

/**
 * M3 Step 18 (IT) — the seeded demo intents: valid `PrIntentRecord`s, one row per PR however
 * often the seed runs, and `GET /pulls/:id/intent` serves them without an LLM call.
 * Needs Docker; skipped without it.
 */

const hasDocker = await dockerAvailable();
const d = hasDocker ? describe : describe.skip;

const config = () => loadConfig({ ...process.env, NODE_ENV: 'test' } as NodeJS.ProcessEnv);

d('seeded M3 intents (Testcontainers pg)', () => {
  let pg: PgFixture;
  let repoId: string;

  const prByNumber = async (n: number) => {
    const [pr] = await pg.handle.db
      .select()
      .from(t.pullRequests)
      .where(and(eq(t.pullRequests.repoId, repoId), eq(t.pullRequests.number, n)));
    return pr!;
  };

  beforeAll(async () => {
    pg = await startPg();
    await seed(pg.handle.db);
    const [repo] = await pg.handle.db.select().from(t.repos).where(eq(t.repos.fullName, 'acme/payments-api'));
    repoId = repo!.id;
  });
  afterAll(async () => {
    await pg?.stop();
  });

  it('seeds #483 with spec-linked body, two patched files and one out-of-scope CRITICAL finding', async () => {
    const pr = await prByNumber(483);
    expect(pr.body).toContain('specs/rate-limit-overrides.md');
    const files = await pg.handle.db.select().from(t.prFiles).where(eq(t.prFiles.prId, pr.id));
    expect(files).toHaveLength(2);
    for (const f of files) expect(f.patch).toContain('@@');

    const reviews = await pg.handle.db.select().from(t.reviews).where(eq(t.reviews.prId, pr.id));
    expect(reviews).toHaveLength(1);
    const findings = await pg.handle.db.select().from(t.findings).where(eq(t.findings.reviewId, reviews[0]!.id));
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({ severity: 'CRITICAL', category: 'security', scope: 'out' });
  });

  it('stores ready intents that parse as PrIntentRecord, and re-seeding leaves one row per PR', async () => {
    await seed(pg.handle.db);
    await seed(pg.handle.db);

    for (const n of [482, 483]) {
      const pr = await prByNumber(n);
      const rows = await pg.handle.db.select().from(t.prIntent).where(eq(t.prIntent.prId, pr.id));
      expect(rows, `#${n}`).toHaveLength(1);
      const row = rows[0]!;
      expect(row.status).toBe('ready');
      expect(row.headSha).toBe(pr.headSha);
      const record = PrIntentRecord.safeParse({
        pr_id: row.prId,
        intent: row.intent,
        in_scope: row.inScope,
        out_of_scope: row.outOfScope,
        confidence: row.confidence,
        sources: row.sources,
        missing_context: row.missingContext,
        notes: row.notes,
        head_sha: row.headSha,
        provider: row.provider,
        model: row.model,
        tokens_in: row.tokensIn,
        tokens_out: row.tokensOut,
        cost_usd: row.costUsd,
        derived_at: row.derivedAt.toISOString(),
      });
      expect(record.success, `#${n}: ${record.error?.message}`).toBe(true);
    }

    const [pr483] = await pg.handle.db.select().from(t.pullRequests).where(eq(t.pullRequests.number, 483));
    const [row] = await pg.handle.db.select().from(t.prIntent).where(eq(t.prIntent.prId, pr483!.id));
    expect(row!.confidence).toBe('high');
    expect(row!.missingContext).toEqual([expect.objectContaining({ reason: 'requires auth' })]);
    expect(row!.sources.map((s) => `${s.kind}:${s.status}`)).toEqual(
      expect.arrayContaining(['repo_doc:used', 'web_doc:unavailable']),
    );
    expect(row!.sources.find((s) => s.ref === 'specs/rate-limit-overrides.md')).toMatchObject({
      kind: 'repo_doc',
      status: 'used',
    });
    // every missing_context entry corresponds to an unavailable source with the same reason
    for (const m of row!.missingContext) {
      expect(row!.sources.find((s) => s.ref === m.ref)).toMatchObject({ status: 'unavailable', reason: m.reason });
    }

    const pr482 = await prByNumber(482);
    const [row482] = await pg.handle.db.select().from(t.prIntent).where(eq(t.prIntent.prId, pr482.id));
    expect(row482!.confidence).toBe('medium');
  });

  it('GET /pulls/:id/intent returns ready for #483 with zero LLM calls', async () => {
    const llm = new MockLLMProvider('openai');
    const app = await buildApp({
      config: config(),
      db: pg.handle.db,
      overrides: {
        embedder: new MockEmbedder(),
        git: new MockGitClient(),
        github: new MockGitHubClient(),
        docFetcher: new MockDocFetcher(),
        llm: { openrouter: llm, openai: llm },
      },
    });
    try {
      const pr = await prByNumber(483);
      const res = await app.inject({ method: 'GET', url: `/pulls/${pr.id}/intent` });
      expect(res.statusCode).toBe(200);
      const body = PrIntentResponse.parse(res.json());
      expect(body.status).toBe('ready');
      expect(llm.calls).toHaveLength(0);
    } finally {
      await app.close();
    }
  });
});
