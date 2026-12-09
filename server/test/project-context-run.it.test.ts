import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startPg, dockerAvailable, type PgFixture } from './helpers/pg.js';
import { waitForPrRuns } from './helpers/runs.js';
import { buildTestApp as buildApp } from './helpers/app.js';
import { loadConfig } from '../src/platform/config.js';
import { seed } from '../src/db/seed.js';
import { MockLLMProvider, MockEmbedder, MockGitClient } from '../src/adapters/mocks.js';
import * as t from '../src/db/schema.js';
import type { Review } from '@devdigest/shared';

const hasDocker = await dockerAvailable();
const d = hasDocker ? describe : describe.skip;

const config = () => loadConfig({ ...process.env, NODE_ENV: 'test' } as NodeJS.ProcessEnv);

const DIFF = `diff --git a/src/config.ts b/src/config.ts
--- a/src/config.ts
+++ b/src/config.ts
@@ -10,3 +10,4 @@
   port: 3000,
+  stripeKey: "sk_live_xxx",
   redisUrl: x,`;

const REVIEW: Review = { verdict: 'approve', summary: 'ok', score: 95, findings: [] };

/**
 * SPEC-01 T8: the run reads attached documents from the PR's repository working
 * copy (real fs, real ProjectContextService), skips what is missing, and
 * persists the trace.
 */
d('project context on the run path (Testcontainers pg)', () => {
  let pg: PgFixture;
  let workspaceId: string;
  const dirs: string[] = [];
  let prSeq = 0;

  beforeAll(async () => {
    pg = await startPg();
    await seed(pg.handle.db);
    const [ws] = await pg.handle.db.select().from(t.workspaces);
    workspaceId = ws!.id;
  });
  afterAll(async () => {
    await pg?.stop();
    await Promise.all(dirs.map((p) => rm(p, { recursive: true, force: true })));
  });

  async function cloneWith(files: Record<string, string>): Promise<string> {
    const root = await mkdtemp(join(tmpdir(), 'pc-run-'));
    dirs.push(root);
    for (const [rel, text] of Object.entries(files)) {
      await mkdir(join(root, rel, '..'), { recursive: true });
      await writeFile(join(root, rel), text);
    }
    return root;
  }

  async function repoAndPr(clonePath: string) {
    const name = `ctx-repo-${prSeq++}`;
    const [repo] = await pg.handle.db
      .insert(t.repos)
      .values({ workspaceId, owner: 'acme', name, fullName: `acme/${name}`, clonePath })
      .returning();
    const [pr] = await pg.handle.db
      .insert(t.pullRequests)
      .values({
        workspaceId,
        repoId: repo!.id,
        number: 1,
        title: 'Add config',
        author: 'a',
        branch: 'feat/x',
        base: 'main',
        headSha: 'a1b2c3d4',
        additions: 1,
        deletions: 0,
        filesCount: 1,
        status: 'needs_review',
        body: null,
      })
      .returning();
    await pg.handle.db.insert(t.prFiles).values({
      prId: pr!.id,
      path: 'src/config.ts',
      additions: 1,
      deletions: 0,
      patch: '@@ -10,3 +10,4 @@\n   port: 3000,\n+  stripeKey: "sk_live_xxx",\n   redisUrl: x,',
    });
    return { repo: repo!, pr: pr! };
  }

  async function agentWithPaths(app: Awaited<ReturnType<typeof buildApp>>, paths: string[]) {
    const agent = (
      await app.inject({
        method: 'POST',
        url: '/agents',
        payload: { name: `Ctx ${prSeq}-${Date.now()}`, provider: 'openai', model: 'gpt-4.1', system_prompt: 'rev' },
      })
    ).json();
    const put = await app.inject({ method: 'PUT', url: `/agents/${agent.id}/context`, payload: { paths } });
    expect(put.statusCode).toBe(200);
    return agent as { id: string };
  }

  function app() {
    const llm = new MockLLMProvider('openai', { structured: REVIEW });
    return {
      llm,
      built: buildApp({
        config: config(),
        db: pg.handle.db,
        overrides: { embedder: new MockEmbedder(), git: new MockGitClient({ diff: DIFF }), llm: { openai: llm } },
      }),
    };
  }

  const userMessage = (llm: MockLLMProvider) => {
    const call = llm.calls.find((c) => c.method === 'completeStructured')!;
    return (call.req as { messages: { content: string }[] }).messages[1]!.content;
  };

  it('POST /pulls/:id/review reads the working copy, skips the missing path, persists the trace (AC-39, 44, 45, 51)', async () => {
    const clone = await cloneWith({ 'specs/rules.md': '# Rules\nModule api/ never imports db/.' });
    const { pr } = await repoAndPr(clone);
    const { llm, built } = app();
    const a = await built;
    const agent = await agentWithPaths(a, ['specs/rules.md', 'specs/gone.md']);

    const res = await a.inject({ method: 'POST', url: `/pulls/${pr.id}/review`, payload: { agentId: agent.id } });
    expect(res.statusCode).toBe(200);
    await waitForPrRuns(pg.handle.db, pr.id, { expected: 1 });

    const user = userMessage(llm);
    expect(user).toContain('## Project context\n<untrusted source="doc:specs/rules.md">');
    expect(user).toContain('Module api/ never imports db/.');

    const runId = res.json().runs[0].run_id;
    const trace = (await a.inject({ method: 'GET', url: `/runs/${runId}/trace` })).json();
    expect(trace.specs_read).toEqual(['specs/rules.md']);
    expect(trace.specs_skipped).toEqual([{ path: 'specs/gone.md', reason: 'missing' }]);
    expect(trace.prompt_assembly.specs_detail).toEqual([
      expect.objectContaining({ path: 'specs/rules.md', from: 'agent', tokens: expect.any(Number) }),
    ]);
    expect(trace.prompt_assembly.specs).toContain('specs/rules.md');
    const msgs = trace.log.map((l: { msg: string }) => l.msg);
    expect(msgs).toContain('Project context: skipped specs/gone.md (missing)');
    expect(msgs.some((m: string) => /^Project context: 1 document\(s\), \d+ tok$/.test(m))).toBe(true);
    await a.close();
  });

  it('an attached path is read from the PR\'s repository B, not from repository A (AC-61)', async () => {
    const cloneA = await cloneWith({ 'specs/rules.md': 'CONTENT-FROM-A' });
    const cloneB = await cloneWith({ 'specs/rules.md': 'CONTENT-FROM-B' });
    await repoAndPr(cloneA);
    const { pr: prB } = await repoAndPr(cloneB);
    const { llm, built } = app();
    const a = await built;
    const agent = await agentWithPaths(a, ['specs/rules.md']);

    await a.inject({ method: 'POST', url: `/pulls/${prB.id}/review`, payload: { agentId: agent.id } });
    await waitForPrRuns(pg.handle.db, prB.id, { expected: 1 });

    const user = userMessage(llm);
    expect(user).toContain('CONTENT-FROM-B');
    expect(user).not.toContain('CONTENT-FROM-A');
    await a.close();
  });
});
