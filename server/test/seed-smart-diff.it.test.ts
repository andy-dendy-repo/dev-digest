import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { PrIntentResponse, SmartDiff } from '@devdigest/shared';
import { startPg, dockerAvailable, type PgFixture } from './helpers/pg.js';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/platform/config.js';
import { seed } from '../src/db/seed.js';
import { PR_484_FINDING_TITLES, PR_484_TITLE } from '../src/db/seed-smart-diff.js';
import { classifyFile } from '../src/modules/smart-diff/classify.js';
import { MockDocFetcher, MockEmbedder, MockGitClient, MockGitHubClient, MockLLMProvider } from '../src/adapters/mocks.js';
import * as t from '../src/db/schema.js';

/**
 * M3 Smart Diff (IT) — the seeded demo PR #484: patched files in all five roles, two retry.ts
 * findings on added lines, one dispatch.ts finding outside its hunk, idempotent seeding, and
 * `GET /pulls/:id/smart-diff` / `/intent` served without an LLM call. Needs Docker.
 */

const hasDocker = await dockerAvailable();
const d = hasDocker ? describe : describe.skip;

const config = () => loadConfig({ ...process.env, NODE_ENV: 'test' } as NodeJS.ProcessEnv);

/** New-side line ranges of a patch: lines that exist in the new file, and which of them are `+`. */
function parsePatch(patch: string) {
  const added = new Set<number>();
  let hunkStart = Infinity;
  let hunkEnd = -Infinity;
  let line = 0;
  for (const l of patch.split('\n')) {
    const m = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/.exec(l);
    if (m) {
      line = Number(m[1]);
      hunkStart = Math.min(hunkStart, line);
      hunkEnd = Math.max(hunkEnd, line + Number(m[2] ?? 1) - 1);
      continue;
    }
    if (l.startsWith('-')) continue;
    if (l.startsWith('+')) added.add(line);
    line += 1;
  }
  return { added, hunkStart, hunkEnd };
}

d('seeded M3 smart-diff PR #484 (Testcontainers pg)', () => {
  let pg: PgFixture;
  let repoId: string;

  const pr484 = async () => {
    const [pr] = await pg.handle.db
      .select()
      .from(t.pullRequests)
      .where(and(eq(t.pullRequests.repoId, repoId), eq(t.pullRequests.number, 484)));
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

  it('seeds six patched files covering all five roles, with totals matching the rows', async () => {
    const pr = await pr484();
    expect(pr.title).toBe(PR_484_TITLE);
    const files = await pg.handle.db.select().from(t.prFiles).where(eq(t.prFiles.prId, pr.id));
    expect(files).toHaveLength(6);
    for (const f of files) expect(f.patch, f.path).toContain('@@');
    expect(new Set(files.map((f) => classifyFile(f.path)))).toEqual(
      new Set(['core', 'tests', 'wiring', 'docs', 'boilerplate']),
    );
    expect(pr.filesCount).toBe(6);
    expect(pr.additions).toBe(files.reduce((n, f) => n + f.additions, 0));
    expect(pr.deletions).toBe(files.reduce((n, f) => n + f.deletions, 0));
  });

  it('puts the two retry.ts findings on added lines and the dispatch.ts one outside its hunk', async () => {
    const pr = await pr484();
    const files = await pg.handle.db.select().from(t.prFiles).where(eq(t.prFiles.prId, pr.id));
    const [review] = await pg.handle.db.select().from(t.reviews).where(eq(t.reviews.prId, pr.id));
    const found = await pg.handle.db.select().from(t.findings).where(eq(t.findings.reviewId, review!.id));
    expect(found).toHaveLength(3);
    const byTitle = Object.fromEntries(found.map((f) => [f.title, f]));
    const patchOf = (path: string) => parsePatch(files.find((f) => f.path === path)!.patch!);

    const critical = byTitle[PR_484_FINDING_TITLES.critical]!;
    const warning = byTitle[PR_484_FINDING_TITLES.warning]!;
    const suggestion = byTitle[PR_484_FINDING_TITLES.suggestion]!;
    expect([critical.severity, warning.severity, suggestion.severity]).toEqual(['CRITICAL', 'WARNING', 'SUGGESTION']);
    for (const f of [critical, warning]) {
      expect(f.file).toBe('src/webhooks/retry.ts');
      expect(patchOf(f.file).added.has(f.startLine), `${f.title} @${f.startLine}`).toBe(true);
    }
    const dispatch = patchOf('src/webhooks/dispatch.ts');
    expect(suggestion.file).toBe('src/webhooks/dispatch.ts');
    expect(suggestion.startLine < dispatch.hunkStart || suggestion.startLine > dispatch.hunkEnd).toBe(true);
    expect(review).toMatchObject({ kind: 'review', agentId: null, verdict: 'request_changes' });
  });

  it('seeding twice leaves one PR, one review and one intent row', async () => {
    await seed(pg.handle.db);
    await seed(pg.handle.db);
    const pr = await pr484();
    const prs = await pg.handle.db
      .select()
      .from(t.pullRequests)
      .where(and(eq(t.pullRequests.repoId, repoId), eq(t.pullRequests.number, 484)));
    expect(prs).toHaveLength(1);
    expect(await pg.handle.db.select().from(t.reviews).where(eq(t.reviews.prId, pr.id))).toHaveLength(1);
    expect(await pg.handle.db.select().from(t.prIntent).where(eq(t.prIntent.prId, pr.id))).toHaveLength(1);
    expect(await pg.handle.db.select().from(t.prFiles).where(eq(t.prFiles.prId, pr.id))).toHaveLength(6);
  });

  it('smart-diff shows two flagged core files and nothing elsewhere; intent is ready; no LLM call', async () => {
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
      const pr = await pr484();
      const sd = SmartDiff.parse((await app.inject({ method: 'GET', url: `/pulls/${pr.id}/smart-diff` })).json());
      const flagged = (role: string) =>
        sd.groups.find((g) => g.role === role)!.files.filter((f) => f.finding_lines.length > 0);
      expect(flagged('core').map((f) => f.path).sort()).toEqual(['src/webhooks/dispatch.ts', 'src/webhooks/retry.ts']);
      for (const role of ['tests', 'wiring', 'docs', 'boilerplate']) expect(flagged(role), role).toHaveLength(0);

      const intent = await app.inject({ method: 'GET', url: `/pulls/${pr.id}/intent` });
      expect(PrIntentResponse.parse(intent.json()).status).toBe('ready');
      expect(llm.calls).toHaveLength(0);
    } finally {
      await app.close();
    }
  });
});
