import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { BlastRadiusResponse, PrHistoryResponse } from '@devdigest/shared';
import type { GitHubClient } from '@devdigest/shared';
import { startPg, dockerAvailable, type PgFixture } from './helpers/pg.js';
import { buildTestApp } from './helpers/app.js';
import { loadConfig } from '../src/platform/config.js';
import { seed } from '../src/db/seed.js';
import {
  MockDocFetcher,
  MockEmbedder,
  MockGitClient,
  MockGitHubClient,
  MockLLMProvider,
} from '../src/adapters/mocks.js';
import type { RepoIntel, BlastResult, IndexState } from '../src/modules/repo-intel/types.js';
import * as t from '../src/db/schema.js';

/**
 * M4 blast radius (IT) — `GET /pulls/:id/blast` and `/history` over real Postgres. The facade is
 * a recording partial fake; no LLM is ever called. Needs Docker; skipped without it.
 */

const hasDocker = await dockerAvailable();
const d = hasDocker ? describe : describe.skip;

const config = () => loadConfig({ ...process.env, NODE_ENV: 'test' } as NodeJS.ProcessEnv);

const FILES = [
  { path: 'src/service.ts', additions: 10, deletions: 2 },
  { path: 'src/index.ts', additions: 1, deletions: 1 },
];

let seq = 0;
async function setupPr(db: PgFixture['handle']['db'], workspaceId: string, withFiles = true) {
  const name = `blast-${seq++}`;
  const [repo] = await db
    .insert(t.repos)
    .values({ workspaceId, owner: 'acme', name, fullName: `acme/${name}` })
    .returning();
  const [pr] = await db
    .insert(t.pullRequests)
    .values({
      workspaceId,
      repoId: repo!.id,
      number: 700 + seq,
      title: 'Blast fixture',
      author: 'marisa.koch',
      branch: 'feat/blast',
      base: 'main',
      headSha: 'c0ffee00',
      additions: 11,
      deletions: 3,
      filesCount: FILES.length,
      status: 'needs_review',
      body: 'Fixture.',
    })
    .returning();
  if (withFiles) {
    await db.insert(t.prFiles).values(FILES.map((f) => ({ prId: pr!.id, ...f, patch: '@@ -1 +1 @@\n+x' })));
  }
  return pr!;
}

const forbiddenGitHub = (hits: string[]): GitHubClient =>
  new Proxy({} as GitHubClient, {
    get: (_t, prop) =>
      prop === 'then'
        ? undefined
        : () => {
            hits.push(String(prop));
            throw new Error(`blast reached GitHub: ${String(prop)}`);
          },
  });

const RESULT: BlastResult = {
  changedSymbols: [{ file: 'src/service.ts', name: 'run', kind: 'function' }],
  callers: [{ file: 'src/routes.ts', symbol: 'handler', viaSymbol: 'run', line: 12, rank: 0.7 }],
  impactedEndpoints: ['GET /run'],
  factsByFile: { 'src/routes.ts': { endpoints: ['GET /run'], crons: [] } },
  degraded: false,
};

function state(over: Partial<IndexState> = {}): IndexState {
  return {
    repoId: 'r',
    status: 'full',
    filesIndexed: 5,
    filesSkipped: 0,
    durationMs: 1,
    lastIndexedSha: 'abc123',
    indexerVersion: 2,
    updatedAt: new Date(0),
    ...over,
  };
}

/** Partial facade that records the arguments of every call. */
function fakeIntel(st: IndexState = state()) {
  const blastCalls: { repoId: string; files: string[] }[] = [];
  const intel = {
    getBlastRadius: async (repoId: string, files: string[]) => {
      blastCalls.push({ repoId, files });
      return RESULT;
    },
    getIndexState: async () => st,
  } as unknown as RepoIntel;
  return { intel, blastCalls };
}

d('M4 blast radius API (Testcontainers pg)', () => {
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

  const baseOverrides = () => ({
    embedder: new MockEmbedder(),
    git: new MockGitClient(),
    docFetcher: new MockDocFetcher(),
  });

  it('reads the stored files, calls the facade once, and never reaches GitHub or an LLM', async () => {
    const db = pg.handle.db;
    const llms = [new MockLLMProvider('openai'), new MockLLMProvider('anthropic')];
    const hits: string[] = [];
    const { intel, blastCalls } = fakeIntel();
    const app = await buildTestApp({
      config: config(),
      db,
      overrides: {
        ...baseOverrides(),
        repoIntel: intel,
        github: forbiddenGitHub(hits),
        llm: { openai: llms[0]!, anthropic: llms[1]!, openrouter: llms[0]! },
      },
    });
    const pr = await setupPr(db, workspaceId);

    const res = await app.inject({ method: 'GET', url: `/pulls/${pr.id}/blast` });
    expect(res.statusCode).toBe(200);
    const body = BlastRadiusResponse.parse(res.json());
    expect(body.downstream[0]).toMatchObject({ symbol: 'run', endpoints_affected: ['GET /run'], rank: 0.7 });
    expect(body.degraded).toBe(false);
    expect(body.indexed_sha).toBe('abc123');
    expect(blastCalls).toEqual([{ repoId: pr.repoId, files: FILES.map((f) => f.path) }]);
    expect(hits).toEqual([]);
    for (const llm of llms) expect(llm.calls.length).toBe(0);
    await app.close();
  });

  it('loads and persists pr_files through GitHub when none are stored', async () => {
    const db = pg.handle.db;
    const { intel, blastCalls } = fakeIntel();
    const gh: GitHubClient = new MockGitHubClient();
    const app = await buildTestApp({
      config: config(),
      db,
      overrides: { ...baseOverrides(), repoIntel: intel, github: gh },
    });
    const pr = await setupPr(db, workspaceId, false);

    const res = await app.inject({ method: 'GET', url: `/pulls/${pr.id}/blast` });
    expect(res.statusCode).toBe(200);
    expect(blastCalls[0]!.files).toEqual(['src/config.ts']);
    const rows = await db.select().from(t.prFiles).where(eq(t.prFiles.prId, pr.id));
    expect(rows.map((r) => r.path)).toEqual(['src/config.ts']);
    await app.close();
  });

  it('marks a partial index as degraded with index_partial', async () => {
    const db = pg.handle.db;
    const { intel } = fakeIntel(state({ status: 'partial' }));
    const app = await buildTestApp({
      config: config(),
      db,
      overrides: { ...baseOverrides(), repoIntel: intel },
    });
    const pr = await setupPr(db, workspaceId);

    const body = BlastRadiusResponse.parse((await app.inject({ method: 'GET', url: `/pulls/${pr.id}/blast` })).json());
    expect(body.degraded).toBe(true);
    expect(body.reason).toBe('index_partial');
    await app.close();
  });

  it('404 for another workspace or an unknown id, 422 for a malformed id (both routes)', async () => {
    const db = pg.handle.db;
    const { intel } = fakeIntel();
    const app = await buildTestApp({
      config: config(),
      db,
      overrides: { ...baseOverrides(), repoIntel: intel, github: new MockGitHubClient() },
    });
    const [other] = await db.insert(t.workspaces).values({ name: `other-${seq++}` }).returning();
    const foreign = await setupPr(db, other!.id);

    for (const route of ['blast', 'history']) {
      expect((await app.inject({ method: 'GET', url: `/pulls/${foreign.id}/${route}` })).statusCode).toBe(404);
      expect((await app.inject({ method: 'GET', url: `/pulls/${randomUUID()}/${route}` })).statusCode).toBe(404);
      expect((await app.inject({ method: 'GET', url: `/pulls/not-a-uuid/${route}` })).statusCode).toBe(422);
    }
    await app.close();
  });

  it('history: lists merged PRs, and degrades to github_error (200) when GitHub throws', async () => {
    const db = pg.handle.db;
    const mergedPulls = [
      { number: 3, title: 'Earlier change', author: 'ann', mergedAt: '2026-01-01T00:00:00Z', filesOverlap: ['src/service.ts'] },
    ];
    const ok = await buildTestApp({
      config: config(),
      db,
      overrides: { ...baseOverrides(), github: new MockGitHubClient({ mergedPulls }) },
    });
    const pr = await setupPr(db, workspaceId);
    const res = await ok.inject({ method: 'GET', url: `/pulls/${pr.id}/history` });
    expect(res.statusCode).toBe(200);
    const body = PrHistoryResponse.parse(res.json());
    expect(body.unavailable_reason).toBeNull();
    expect(body.history).toEqual([
      { pr_number: 3, title: 'Earlier change', merged_at: '2026-01-01T00:00:00Z', author: 'ann', files_overlap: ['src/service.ts'], notes: '' },
    ]);
    await ok.close();

    const broken: GitHubClient = new MockGitHubClient();
    broken.listMergedPullsTouching = async () => {
      throw new Error('boom');
    };
    const bad = await buildTestApp({ config: config(), db, overrides: { ...baseOverrides(), github: broken } });
    const res2 = await bad.inject({ method: 'GET', url: `/pulls/${pr.id}/history` });
    expect(res2.statusCode).toBe(200);
    expect(PrHistoryResponse.parse(res2.json())).toEqual({ history: [], unavailable_reason: 'github_error' });
    await bad.close();
  });
});
