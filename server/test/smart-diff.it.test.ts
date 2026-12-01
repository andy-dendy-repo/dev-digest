import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import { SmartDiff } from '@devdigest/shared';
import type { GitHubClient } from '@devdigest/shared';
import { startPg, dockerAvailable, type PgFixture } from './helpers/pg.js';
import { buildTestApp } from './helpers/app.js';
import { loadConfig } from '../src/platform/config.js';
import { seed } from '../src/db/seed.js';
import { MockDocFetcher, MockEmbedder, MockGitClient, MockLLMProvider } from '../src/adapters/mocks.js';
import * as t from '../src/db/schema.js';

/**
 * M3 Smart Diff (IT) — `GET /pulls/:id/smart-diff` over real Postgres. No LLM and no GitHub
 * call: every mock LLM keeps `calls.length === 0` and the GitHub client throws on any method.
 * Needs Docker; skipped without it.
 */

const hasDocker = await dockerAvailable();
const d = hasDocker ? describe : describe.skip;

const config = () => loadConfig({ ...process.env, NODE_ENV: 'test' } as NodeJS.ProcessEnv);

const FILES = [
  { path: 'src/service.ts', additions: 10, deletions: 2 },
  { path: 'src/service.test.ts', additions: 5, deletions: 0 },
  { path: 'src/index.ts', additions: 1, deletions: 1 },
  { path: 'docs/guide.md', additions: 3, deletions: 0 },
  { path: 'pnpm-lock.yaml', additions: 40, deletions: 20 },
];
const ROLES = ['core', 'tests', 'wiring', 'docs', 'boilerplate'];

let seq = 0;
async function setupPr(db: PgFixture['handle']['db'], workspaceId: string) {
  const name = `smart-diff-${seq++}`;
  const [repo] = await db
    .insert(t.repos)
    .values({ workspaceId, owner: 'acme', name, fullName: `acme/${name}` })
    .returning();
  const [pr] = await db
    .insert(t.pullRequests)
    .values({
      workspaceId,
      repoId: repo!.id,
      number: 900 + seq,
      title: 'Smart diff fixture',
      author: 'marisa.koch',
      branch: 'feat/sd',
      base: 'main',
      headSha: 'c0ffee00',
      additions: 59,
      deletions: 23,
      filesCount: FILES.length,
      status: 'needs_review',
      body: 'Fixture.',
    })
    .returning();
  await db.insert(t.prFiles).values(FILES.map((f) => ({ prId: pr!.id, ...f, patch: '@@ -1 +1 @@\n+x' })));
  return pr!;
}

async function addReview(
  db: PgFixture['handle']['db'],
  workspaceId: string,
  prId: string,
  o: { agentId: string | null; at: string; kind?: 'review' | 'summary'; findings: [string, number, string?][] },
) {
  const [review] = await db
    .insert(t.reviews)
    .values({ workspaceId, prId, agentId: o.agentId, kind: o.kind ?? 'review', createdAt: new Date(o.at) })
    .returning();
  await db.insert(t.findings).values(
    o.findings.map(([file, line, state]) => ({
      reviewId: review!.id,
      file,
      startLine: line,
      endLine: line,
      severity: 'WARNING',
      category: 'bug',
      title: `finding ${file}:${line}`,
      rationale: 'r',
      confidence: 0.9,
      dismissedAt: state === 'dismissed' ? new Date(o.at) : null,
    })),
  );
}

/** A GitHub client that fails the test on any use. */
const forbiddenGitHub = (hits: string[]): GitHubClient =>
  new Proxy({} as GitHubClient, {
    get: (_t, prop) =>
      prop === 'then'
        ? undefined
        : () => {
            hits.push(String(prop));
            throw new Error(`smart-diff reached GitHub: ${String(prop)}`);
          },
  });

d('M3 smart diff API (Testcontainers pg)', () => {
  let pg: PgFixture;
  let workspaceId: string;

  beforeAll(async () => {
    pg = await startPg();
    await seed(pg.handle.db);
    const [ws] = await pg.handle.db.select().from(t.workspaces);
    workspaceId = ws!.id;
  });
  afterAll(async () => {
    await pg?.stop();
  });

  it('groups stored files by role, uses the latest review per agent, and never calls LLM or GitHub', async () => {
    const db = pg.handle.db;
    const llms = [new MockLLMProvider('openai'), new MockLLMProvider('anthropic')];
    const hits: string[] = [];
    const app = await buildTestApp({
      config: config(),
      db,
      overrides: {
        embedder: new MockEmbedder(),
        git: new MockGitClient(),
        docFetcher: new MockDocFetcher(),
        github: forbiddenGitHub(hits),
        llm: { openai: llms[0]!, anthropic: llms[1]!, openrouter: llms[0]! },
      },
    });
    const pr = await setupPr(db, workspaceId);
    const get = () => app.inject({ method: 'GET', url: `/pulls/${pr.id}/smart-diff` });

    const before = await get();
    expect(before.statusCode).toBe(200);
    const empty = SmartDiff.parse(before.json());
    expect(empty.groups.map((g) => g.role)).toEqual(ROLES);
    expect(empty.groups.flatMap((g) => g.files).every((f) => f.finding_lines.length === 0)).toBe(true);
    expect(empty.groups.flatMap((g) => g.files)).toHaveLength(FILES.length);

    const agentA = randomUUID();
    const agentB = randomUUID();
    await addReview(db, workspaceId, pr.id, { agentId: agentA, at: '2026-01-01T00:00:00Z', findings: [['src/service.ts', 5]] });
    await addReview(db, workspaceId, pr.id, {
      agentId: agentA,
      at: '2026-01-02T00:00:00Z',
      findings: [['src/service.ts', 7], ['src/service.ts', 7], ['src/service.ts', 3], ['src/service.ts', 11, 'dismissed']],
    });
    await addReview(db, workspaceId, pr.id, { agentId: agentB, at: '2026-01-01T12:00:00Z', findings: [['src/index.ts', 9]] });
    await addReview(db, workspaceId, pr.id, {
      agentId: agentA,
      at: '2026-01-09T00:00:00Z',
      kind: 'summary',
      findings: [['src/service.ts', 99]],
    });

    const after = SmartDiff.parse((await get()).json());
    const byPath = Object.fromEntries(after.groups.flatMap((g) => g.files).map((f) => [f.path, f.finding_lines]));
    expect(byPath['src/service.ts']).toEqual([3, 7, 11]);
    expect(byPath['src/index.ts']).toEqual([9]);
    expect(byPath['src/service.test.ts']).toEqual([]);
    expect(after.split_suggestion.total_lines).toBe(12 + 5 + 2 + 3 + 60);

    for (const llm of llms) expect(llm.calls.length).toBe(0);
    expect(hits).toEqual([]);
    await app.close();
  });

  it('404 for a PR in another workspace or an unknown id, 422 for a malformed id (validation status)', async () => {
    const db = pg.handle.db;
    const app = await buildTestApp({
      config: config(),
      db,
      overrides: { embedder: new MockEmbedder(), git: new MockGitClient(), docFetcher: new MockDocFetcher() },
    });
    const [other] = await db.insert(t.workspaces).values({ name: `other-${seq++}` }).returning();
    const foreign = await setupPr(db, other!.id);

    expect((await app.inject({ method: 'GET', url: `/pulls/${foreign.id}/smart-diff` })).statusCode).toBe(404);
    expect((await app.inject({ method: 'GET', url: `/pulls/${randomUUID()}/smart-diff` })).statusCode).toBe(404);
    expect((await app.inject({ method: 'GET', url: '/pulls/not-a-uuid/smart-diff' })).statusCode).toBe(422);
    await app.close();
  });
});
