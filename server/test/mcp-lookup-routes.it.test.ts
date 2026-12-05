import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import { PrMeta, ReviewRecord } from '@devdigest/shared';
import type { GitHubClient } from '@devdigest/shared';
import { startPg, dockerAvailable, type PgFixture } from './helpers/pg.js';
import { buildTestApp } from './helpers/app.js';
import { loadConfig } from '../src/platform/config.js';
import { seed } from '../src/db/seed.js';
import { MockDocFetcher, MockEmbedder, MockGitClient } from '../src/adapters/mocks.js';
import * as t from '../src/db/schema.js';

/**
 * M4 lookup routes (IT) — the two reads `devdigest-mcp` needs, over real Postgres:
 *   GET /repos/:id/pulls/:number  → one stored PR, WITHOUT touching GitHub
 *   GET /runs/:id/review          → the review THIS run produced
 *
 * Both are workspace-scoped, so each has a cross-workspace 404 case. The GitHub
 * client throws on any use: the whole point of the PR lookup is that it does not
 * sync. Needs Docker; skipped without it.
 */

const hasDocker = await dockerAvailable();
const d = hasDocker ? describe : describe.skip;

const config = () => loadConfig({ ...process.env, NODE_ENV: 'test' } as NodeJS.ProcessEnv);

/** A GitHub client that fails the test on any use. */
const forbiddenGitHub = (hits: string[]): GitHubClient =>
  new Proxy({} as GitHubClient, {
    get: (_t, prop) =>
      prop === 'then'
        ? undefined
        : () => {
            hits.push(String(prop));
            throw new Error(`lookup route reached GitHub: ${String(prop)}`);
          },
  });

let seq = 0;

async function setupRepoAndPr(
  db: PgFixture['handle']['db'],
  workspaceId: string,
  number: number,
) {
  const name = `mcp-lookup-${seq++}`;
  const [repo] = await db
    .insert(t.repos)
    .values({ workspaceId, owner: 'acme', name, fullName: `acme/${name}` })
    .returning();
  const [pr] = await db
    .insert(t.pullRequests)
    .values({
      workspaceId,
      repoId: repo!.id,
      number,
      title: 'Lookup fixture',
      author: 'marisa.koch',
      branch: 'feat/lookup',
      base: 'main',
      headSha: 'd0cf00d',
      additions: 12,
      deletions: 3,
      filesCount: 2,
      status: 'open',
    })
    .returning();
  return { repo: repo!, pr: pr! };
}

d('M4 MCP lookup routes (Testcontainers pg)', () => {
  let pg: PgFixture;
  let workspaceId: string;
  let otherWorkspaceId: string;
  let hits: string[];
  let app: Awaited<ReturnType<typeof buildTestApp>>;

  beforeAll(async () => {
    pg = await startPg();
    await seed(pg.handle.db);
    const [ws] = await pg.handle.db.select().from(t.workspaces);
    workspaceId = ws!.id;
    const [other] = await pg.handle.db
      .insert(t.workspaces)
      .values({ name: `other-${randomUUID()}` })
      .returning();
    otherWorkspaceId = other!.id;

    hits = [];
    app = await buildTestApp({
      config: config(),
      db: pg.handle.db,
      overrides: {
        embedder: new MockEmbedder(),
        git: new MockGitClient(),
        docFetcher: new MockDocFetcher(),
        github: forbiddenGitHub(hits),
      },
    });
  });
  afterAll(async () => {
    await app?.close();
    await pg?.stop();
  });

  describe('GET /repos/:id/pulls/:number', () => {
    it('resolves a stored PR by its GitHub number, with a real id and no GitHub call', async () => {
      const { repo, pr } = await setupRepoAndPr(pg.handle.db, workspaceId, 482);

      const res = await app.inject({ method: 'GET', url: `/repos/${repo.id}/pulls/482` });

      expect(res.statusCode).toBe(200);
      const body = PrMeta.parse(res.json());
      // `PrMeta.id` is nullish in the contract; the whole point of this route is
      // handing a caller the uuid, so assert it is really there.
      expect(body.id).toBe(pr.id);
      expect(body.number).toBe(482);
      expect(body.title).toBe('Lookup fixture');
      expect(hits).toEqual([]);
    });

    it('404s an unknown number and a repo in another workspace', async () => {
      const { repo } = await setupRepoAndPr(pg.handle.db, workspaceId, 7001);
      const foreign = await setupRepoAndPr(pg.handle.db, otherWorkspaceId, 7002);

      const unknown = await app.inject({ method: 'GET', url: `/repos/${repo.id}/pulls/999999` });
      expect(unknown.statusCode).toBe(404);

      const crossWorkspace = await app.inject({
        method: 'GET',
        url: `/repos/${foreign.repo.id}/pulls/7002`,
      });
      expect(crossWorkspace.statusCode).toBe(404);
      expect(hits).toEqual([]);
    });

    it('422s a non-numeric number and a non-uuid repo id', async () => {
      const { repo } = await setupRepoAndPr(pg.handle.db, workspaceId, 7003);
      const notANumber = await app.inject({ method: 'GET', url: `/repos/${repo.id}/pulls/abc` });
      expect(notANumber.statusCode).toBe(422);

      const notAUuid = await app.inject({ method: 'GET', url: '/repos/not-a-uuid/pulls/1' });
      expect(notAUuid.statusCode).toBe(422);
    });

    it('422s a number past int4 instead of letting Postgres raise 22003 as a 500', async () => {
      const { repo } = await setupRepoAndPr(pg.handle.db, workspaceId, 7004);
      // `pull_requests.number` is int4. Without the bound in RepoPullParams this
      // reaches Drizzle and comes back as a generic internal_error.
      const tooBig = await app.inject({ method: 'GET', url: `/repos/${repo.id}/pulls/9999999999` });
      expect(tooBig.statusCode).toBe(422);
      expect(tooBig.json().error.code).toBe('validation_error');

      const zero = await app.inject({ method: 'GET', url: `/repos/${repo.id}/pulls/0` });
      expect(zero.statusCode).toBe(422);
    });
  });

  describe('GET /runs/:id/review', () => {
    async function setupRun(
      ws: string,
      opts: { withReview: boolean; status?: string },
    ): Promise<{ runId: string; prId: string; agentId: string }> {
      const { pr } = await setupRepoAndPr(pg.handle.db, ws, 8000 + seq);
      const [agent] = await pg.handle.db
        .insert(t.agents)
        .values({
          workspaceId: ws,
          name: `Lookup Reviewer ${seq}`,
          description: 'fixture',
          provider: 'openai',
          model: 'gpt-4o-mini',
          systemPrompt: 'review',
        })
        .returning();
      const [run] = await pg.handle.db
        .insert(t.agentRuns)
        .values({
          workspaceId: ws,
          agentId: agent!.id,
          prId: pr.id,
          status: opts.status ?? 'done',
        })
        .returning();
      if (opts.withReview) {
        const [review] = await pg.handle.db
          .insert(t.reviews)
          .values({
            workspaceId: ws,
            prId: pr.id,
            agentId: agent!.id,
            runId: run!.id,
            kind: 'review',
            verdict: 'request_changes',
            summary: 'One real problem.',
            score: 70,
          })
          .returning();
        await pg.handle.db.insert(t.findings).values({
          reviewId: review!.id,
          file: 'src/service.ts',
          startLine: 42,
          endLine: 48,
          severity: 'CRITICAL',
          category: 'bug',
          title: 'Unchecked index',
          rationale: 'Reads past the end of the array.',
          confidence: 0.9,
        });
      }
      return { runId: run!.id, prId: pr.id, agentId: agent!.id };
    }

    it("returns only this run's review, with the agent name filled in", async () => {
      const a = await setupRun(workspaceId, { withReview: true });
      // A second run on the SAME PR: the route must not return its review too.
      const second = await pg.handle.db
        .insert(t.agentRuns)
        .values({ workspaceId, agentId: a.agentId, prId: a.prId, status: 'done' })
        .returning();
      await pg.handle.db.insert(t.reviews).values({
        workspaceId,
        prId: a.prId,
        agentId: a.agentId,
        runId: second[0]!.id,
        kind: 'review',
        summary: 'Second run.',
      });

      const res = await app.inject({ method: 'GET', url: `/runs/${a.runId}/review` });

      expect(res.statusCode).toBe(200);
      const body = ReviewRecord.parse(res.json());
      expect(body.run_id).toBe(a.runId);
      expect(body.summary).toBe('One real problem.');
      expect(body.agent_name).toMatch(/^Lookup Reviewer /);
      expect(body.findings).toHaveLength(1);
      expect(body.findings[0]!.title).toBe('Unchecked index');

      // Same findings as the PR-wide read, filtered to this run — the new route
      // is a narrowing, never a different answer.
      const all = await app.inject({ method: 'GET', url: `/pulls/${a.prId}/reviews` });
      const mine = all.json().filter((r: { run_id: string | null }) => r.run_id === a.runId);
      expect(mine).toHaveLength(1);
      expect(mine[0].findings).toEqual(body.findings);
    });

    it('404s a run that produced no review (failed), a foreign workspace, and an unknown id', async () => {
      const failed = await setupRun(workspaceId, { withReview: false, status: 'failed' });
      const foreign = await setupRun(otherWorkspaceId, { withReview: true });

      const noReview = await app.inject({ method: 'GET', url: `/runs/${failed.runId}/review` });
      expect(noReview.statusCode).toBe(404);

      const crossWorkspace = await app.inject({ method: 'GET', url: `/runs/${foreign.runId}/review` });
      expect(crossWorkspace.statusCode).toBe(404);

      const unknown = await app.inject({ method: 'GET', url: `/runs/${randomUUID()}/review` });
      expect(unknown.statusCode).toBe(404);
    });

    it('422s a non-uuid run id', async () => {
      const res = await app.inject({ method: 'GET', url: '/runs/not-a-uuid/review' });
      expect(res.statusCode).toBe(422);
    });
  });
});
