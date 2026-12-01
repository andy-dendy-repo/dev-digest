import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { CreateSkillRequest, PrIntentRecord, type IntentSource } from '@devdigest/shared';
import * as t from '../src/db/schema.js';
import { seedIntentDemo, PR_482_HEAD_SHA, PR_483_HEAD_SHA } from '../src/db/seed-intent.js';
import { SEED_SKILLS, SEED_AGENT_SKILLS } from '../src/db/seed-skills.js';
import * as prompts from '../src/db/seed-prompts.js';
import { SEED_CONVENTIONS } from '../src/db/seed-conventions.js';
import { locateSnippet } from '../src/modules/conventions/helpers.js';

/**
 * Seed data without a DB: built-in skills pass the same contract a user's skill
 * must pass, links only reference seeded skills, and every built-in prompt is
 * identical to its reviewable copy in docs/agent-prompts/.
 */
describe('seed data', () => {
  it('every seeded skill is a valid CreateSkillRequest with a directive one-sentence description', () => {
    for (const s of SEED_SKILLS) {
      const parsed = CreateSkillRequest.safeParse(s);
      expect(parsed.success, `${s.name}: ${parsed.error?.message}`).toBe(true);
      expect(s.description, s.name).toMatch(/^(Flag|Use when)\b/);
      expect(s.description.trim().endsWith('.'), s.name).toBe(true);
      const lines = s.body.split('\n').length;
      expect(lines, `${s.name} body lines`).toBeGreaterThanOrEqual(15);
      expect(lines, `${s.name} body lines`).toBeLessThanOrEqual(45);
    }
    const names = SEED_SKILLS.map((s) => s.name);
    expect(new Set(names).size).toBe(names.length);
  });

  it('agent links reference seeded skills once each', () => {
    const names = new Set(SEED_SKILLS.map((s) => s.name));
    for (const [agent, links] of Object.entries(SEED_AGENT_SKILLS)) {
      for (const l of links) expect(names.has(l.skill), `${agent} → ${l.skill}`).toBe(true);
      expect(new Set(links.map((l) => l.skill)).size, agent).toBe(links.length);
    }
    const linked = new Set(Object.values(SEED_AGENT_SKILLS).flat().map((l) => l.skill));
    expect(linked.has('api-breaking-changes')).toBe(false);
  });

  it.each([
    ['GENERAL_REVIEWER_PROMPT', 'general-reviewer.md'],
    ['SECURITY_REVIEWER_PROMPT', 'security-reviewer.md'],
    ['PERFORMANCE_REVIEWER_PROMPT', 'performance-reviewer.md'],
    ['TEST_QUALITY_REVIEWER_PROMPT', 'test-quality-reviewer.md'],
  ] as const)('%s matches docs/agent-prompts/%s', (constant, file) => {
    const doc = readFileSync(fileURLToPath(new URL(`../../docs/agent-prompts/${file}`, import.meta.url)), 'utf8');
    expect(prompts[constant]).toBe(doc.replace(/\n$/, ''));
  });

  describe('M3 intent demo data (recorded through a fake Db, no Postgres)', () => {
    const inserts = new Map<unknown, unknown[]>();
    let ran = false;

    // select() finds no existing PR; insert() records the rows and answers `returning()`.
    const fakeDb = {
      select: () => ({ from: () => ({ where: async () => [] as unknown[] }) }),
      insert: (table: unknown) => ({
        values: (v: unknown) => {
          const rows = Array.isArray(v) ? v : [v];
          inserts.set(table, [...(inserts.get(table) ?? []), ...rows]);
          const withIds = rows.map((r, i) => ({ ...(r as object), id: `${String(table === t.pullRequests ? 'pr' : 'row')}-${i}` }));
          return Object.assign(Promise.resolve(withIds), {
            returning: async () => withIds,
            onConflictDoNothing: async () => undefined,
          });
        },
      }),
    };

    const rows = <T>(table: unknown) => {
      return (inserts.get(table) ?? []) as T[];
    };

    const run = async () => {
      if (ran) return;
      ran = true;
      await seedIntentDemo(fakeDb as never, {
        workspaceId: 'ws',
        repoId: 'repo',
        pr482: { id: 'pr482-id' },
      });
    };

    it('creates PR #483 linked to its spec, with two patched files and a matching head sha', async () => {
      await run();
      const [pr] = rows<{ number: number; title: string; body: string; headSha: string }>(t.pullRequests);
      expect(pr).toMatchObject({ number: 483, title: 'Add per-tenant rate-limit overrides', headSha: PR_483_HEAD_SHA });
      expect(pr!.body).toContain('specs/rate-limit-overrides.md');
      const files = rows<{ patch: string }>(t.prFiles);
      expect(files).toHaveLength(2);
      for (const f of files) expect(f.patch).toContain('@@');
    });

    it('seeds exactly one out-of-scope CRITICAL security finding', async () => {
      await run();
      expect(rows(t.reviews)).toHaveLength(1);
      const findings = rows<{ severity: string; category: string; scope: string }>(t.findings);
      expect(findings).toHaveLength(1);
      expect(findings[0]).toMatchObject({ severity: 'CRITICAL', category: 'security', scope: 'out' });
    });

    it('seeds ready intents for #482 and #483 that are valid PrIntentRecords', async () => {
      await run();
      const intents = rows<Record<string, unknown> & { prId: string; headSha: string; sources: IntentSource[] }>(t.prIntent);
      expect(intents.map((i) => i.prId)).toEqual(['pr482-id', 'pr-0']);
      expect(intents.map((i) => i.headSha)).toEqual([PR_482_HEAD_SHA, PR_483_HEAD_SHA]);
      for (const i of intents) {
        expect(i.status).toBe('ready');
        const parsed = PrIntentRecord.safeParse({
          pr_id: i.prId,
          intent: i.intent,
          in_scope: i.inScope,
          out_of_scope: i.outOfScope,
          confidence: i.confidence,
          sources: i.sources,
          missing_context: i.missingContext,
          notes: i.notes,
          head_sha: i.headSha,
          provider: i.provider,
          model: i.model,
          tokens_in: i.tokensIn,
          tokens_out: i.tokensOut,
          cost_usd: i.costUsd,
          derived_at: new Date().toISOString(),
        });
        expect(parsed.success, parsed.error?.message).toBe(true);
      }
    });

    it('#483 reports the auth-gated page as missing context and the spec as read', async () => {
      await run();
      const i483 = rows<{ missingContext: { ref: string; reason: string }[]; sources: IntentSource[] }>(t.prIntent)[1]!;
      expect(i483.missingContext).toEqual([expect.objectContaining({ reason: 'requires auth' })]);
      expect(i483.sources.find((s) => s.ref === 'specs/rate-limit-overrides.md')).toMatchObject({
        kind: 'repo_doc',
        status: 'used',
      });
      // every missing_context entry corresponds to an unavailable source
      for (const m of i483.missingContext) {
        expect(i483.sources.find((s) => s.ref === m.ref)).toMatchObject({ status: 'unavailable', reason: m.reason });
      }
    });
  });

  it('seeded conventions look like grounded extraction output (one accepted)', () => {
    expect(SEED_CONVENTIONS.filter((c) => c.status === 'accepted')).toHaveLength(1);
    for (const c of SEED_CONVENTIONS) {
      expect(c.confidence).toBeGreaterThan(0);
      expect(c.confidence).toBeLessThanOrEqual(1);
      expect(c.evidenceEndLine).toBeGreaterThanOrEqual(c.evidenceStartLine);
      // the snippet would pass the grounding check against itself
      expect(locateSnippet(c.evidenceSnippet, c.evidenceSnippet), c.rule).not.toBeNull();
    }
  });
});
