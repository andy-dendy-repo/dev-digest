import { describe, it, expect } from 'vitest';
import type { Intent } from '@devdigest/shared';
import { collectFacts } from '../src/modules/brief/facts.js';
import { PR_ID, WS, INTENT, MARK, blastResponse, detail, makeBriefDeps } from './helpers/brief.js';

/**
 * SPEC-02 T5 [TDD] — fact readers: per-input status + allowed file set (AC-31, AC-33, AC-34, AC-36, AC-37, AC-88).
 * Hermetic: in-memory fakes of the brief ports (test/helpers/brief.ts).
 *
 * ASSUMED API (src/modules/brief/facts.ts):
 *   collectFacts(deps, workspaceId, prId) -> Promise<{
 *     facts: {
 *       title: string; description: string;
 *       linkedIssue: { title: string; body: string } | null;
 *       intent: Intent | null;
 *       blast: BlastRadiusResponse | null;                 // null when missing
 *       files: { path: string; additions: number; deletions: number; role: SmartDiffRole }[];   // Smart Diff order
 *       docs: { path: string; text: string }[];            // union over enabled agents (A-Z), first position wins
 *     };
 *     statuses: { input: BriefInputName; status: 'used'|'missing'|'empty'; reason?: BriefInputReason | null }[];
 *     allowedFiles: ReadonlySet<string> | string[];        // changed paths (+ blast symbol/caller files only when blast used)
 *   }>
 *   `statuses` has one entry per input of AC-31: title, description, linked_issue, intent, blast_radius, diff_stats, project_context.
 */

type Res = Awaited<ReturnType<typeof collectFacts>>;
const status = (res: Res, input: string) => {
  const s = (res.statuses as { input: string; status: string; reason?: string | null }[]).find((x) => x.input === input);
  if (!s) throw new Error(`no status for ${input}`);
  return { status: s.status, reason: s.reason ?? null };
};
const allowed = (res: Res) => [...(res.allowedFiles as Iterable<string>)].sort();

describe('collectFacts: everything available', () => {
  it('records every input as used; files come in Smart Diff order; allowed = changed files + blast symbol and caller files', async () => {
    const { deps } = makeBriefDeps({
      detail: detail({
        files: [
          { path: 'pnpm-lock.yaml', additions: 500, deletions: 0 },
          { path: 'docs/guide.md', additions: 10, deletions: 0 },
          { path: 'src/limiter.test.ts', additions: 20, deletions: 0 },
          { path: 'src/small.ts', additions: 2, deletions: 1 },
          { path: 'src/limiter.ts', additions: 30, deletions: 2 },
        ],
      }),
    });
    const res = await collectFacts(deps, WS, PR_ID);

    for (const input of ['title', 'description', 'linked_issue', 'intent', 'blast_radius', 'diff_stats', 'project_context']) {
      expect(status(res, input), input).toEqual({ status: 'used', reason: null });
    }
    // role order core, tests, wiring, docs, boilerplate; within a role by lines changed, largest first
    expect(res.facts.files.map((f) => [f.path, f.role])).toEqual([
      ['src/limiter.ts', 'core'],
      ['src/small.ts', 'core'],
      ['src/limiter.test.ts', 'tests'],
      ['docs/guide.md', 'docs'],
      ['pnpm-lock.yaml', 'boilerplate'],
    ]);
    expect(res.facts.title).toContain(MARK.title);
    expect(res.facts.description).toContain(MARK.body);
    expect(res.facts.linkedIssue).toMatchObject({ title: expect.stringContaining(MARK.issueTitle), body: expect.stringContaining(MARK.issueBody) });
    expect(res.facts.intent).toEqual(INTENT);
    expect(res.facts.blast).not.toBeNull();
    expect(res.facts.docs.map((d) => d.path)).toEqual(['specs/rate-limit.md']);
    expect(allowed(res)).toEqual(
      ['docs/guide.md', 'pnpm-lock.yaml', 'src/limiter.test.ts', 'src/limiter.ts', 'src/router.ts', 'src/small.ts'].sort(),
    );
  });
});

describe('collectFacts: intent (AC-33)', () => {
  it.each([
    ['ready', 'used', null],
    ['stale', 'used', null],
    ['deriving', 'missing', 'deriving'],
    ['failed', 'missing', 'derivation_failed'],
    ['none', 'missing', 'not_derived'],
  ] as const)('peek status %s → %s (%s); the brief never starts a derivation', async (peeked, expected, reason) => {
    const peeks: string[] = [];
    const { deps } = makeBriefDeps({
      intent: async () => {
        peeks.push(peeked);
        return peeked === 'ready' || peeked === 'stale' ? { status: peeked, intent: INTENT as Intent } : { status: peeked };
      },
    });
    // the dependency exposes `peek` only: there is no way to derive through it
    expect(Object.keys(deps.intent)).toEqual(['peek']);
    const res = await collectFacts(deps, WS, PR_ID);
    expect(status(res, 'intent')).toEqual({ status: expected, reason });
    expect(res.facts.intent).toEqual(expected === 'used' ? INTENT : null);
    expect(peeks).toHaveLength(1);
  });
});

describe('collectFacts: blast radius (AC-34)', () => {
  it.each(['flag_off', 'index_failed', 'index_partial', 'repo_too_large', 'no_data'] as const)(
    'degraded (%s) → blast_radius missing with that reason; its files are not allowed',
    async (reason) => {
      const { deps } = makeBriefDeps({
        blast: async () =>
          blastResponse({
            degraded: true,
            reason,
            changed_symbols: [{ name: 'other', file: 'src/other-symbol.ts', kind: 'function' }],
          }),
      });
      const res = await collectFacts(deps, WS, PR_ID);
      expect(status(res, 'blast_radius')).toEqual({ status: 'missing', reason });
      expect(res.facts.blast).toBeNull();
      expect(allowed(res)).toEqual(['docs/guide.md', 'src/limiter.test.ts', 'src/limiter.ts']); // changed files only
    },
  );

  it('blast throws → missing/unavailable; the brief still collects everything else', async () => {
    const { deps } = makeBriefDeps({
      blast: async () => {
        throw new Error('repo-intel exploded');
      },
    });
    const res = await collectFacts(deps, WS, PR_ID);
    expect(status(res, 'blast_radius')).toEqual({ status: 'missing', reason: 'unavailable' });
    expect(status(res, 'title').status).toBe('used');
    expect(status(res, 'intent').status).toBe('used');
    expect(allowed(res)).not.toContain('src/router.ts');
  });

  it('a usable blast map adds symbol files and caller files to the allowed set', async () => {
    const { deps } = makeBriefDeps({
      blast: async () =>
        blastResponse({
          changed_symbols: [{ name: 'x', file: 'src/sym-only.ts', kind: 'class' }],
          downstream: [
            { symbol: 'x', callers: [{ name: 'c', file: 'src/caller-only.ts', line: 4 }], endpoints_affected: [], crons_affected: [], rank: 1, truncated: false },
          ],
        }),
    });
    const res = await collectFacts(deps, WS, PR_ID);
    expect(allowed(res)).toEqual(expect.arrayContaining(['src/sym-only.ts', 'src/caller-only.ts', 'src/limiter.ts']));
  });
});

describe('collectFacts: PR detail inputs (AC-37)', () => {
  it('GitHub unreachable (stored snapshot) → linked_issue missing/github_unreachable; title and files still come from the snapshot', async () => {
    const { deps } = makeBriefDeps({ source: 'stored', detail: detail({ linked_issue: undefined }) });
    const res = await collectFacts(deps, WS, PR_ID);
    expect(status(res, 'linked_issue')).toEqual({ status: 'missing', reason: 'github_unreachable' });
    expect(res.facts.linkedIssue).toBeNull();
    expect(status(res, 'title').status).toBe('used');
    expect(status(res, 'diff_stats').status).toBe('used');
  });

  it('GitHub answered and the PR has no linked issue → linked_issue empty', async () => {
    const { deps } = makeBriefDeps({ source: 'github', detail: detail({ linked_issue: null }) });
    const res = await collectFacts(deps, WS, PR_ID);
    expect(status(res, 'linked_issue')).toEqual({ status: 'empty', reason: null });
  });

  it('a blank description is empty; no changed files → diff_stats empty and nothing is allowed', async () => {
    const { deps } = makeBriefDeps({
      detail: detail({ body: '   \n ', files: [] }),
      blast: async () => blastResponse({ changed_symbols: [], downstream: [] }),
    });
    const res = await collectFacts(deps, WS, PR_ID);
    expect(status(res, 'description')).toEqual({ status: 'empty', reason: null });
    expect(status(res, 'diff_stats')).toEqual({ status: 'empty', reason: null });
    expect(res.facts.files).toEqual([]);
    expect(allowed(res)).toEqual([]);
  });
});

describe('collectFacts: project context (AC-35, AC-36)', () => {
  it('no enabled agent → project_context empty', async () => {
    const { deps } = makeBriefDeps({ agents: [] });
    const res = await collectFacts(deps, WS, PR_ID);
    expect(status(res, 'project_context')).toEqual({ status: 'empty', reason: null });
    expect(res.facts.docs).toEqual([]);
  });

  it('every attached document unreadable → project_context empty', async () => {
    const { deps } = makeBriefDeps({ docs: { 'agent-a': { 'specs/gone.md': null } } });
    const res = await collectFacts(deps, WS, PR_ID);
    expect(status(res, 'project_context')).toEqual({ status: 'empty', reason: null });
    expect(res.facts.docs).toEqual([]);
  });

  it('union over enabled agents: agents A–Z by name, each path once at its first position, unreadable skipped', async () => {
    const { deps, state } = makeBriefDeps({
      agents: [
        { id: 'agent-b', name: 'b-agent' },
        { id: 'agent-a', name: 'a-agent' },
      ],
      docs: {
        'agent-b': { 'shared.md': 'B-version', 'b-only.md': 'b text', 'unreadable.md': null },
        'agent-a': { 'a-only.md': 'a text', 'shared.md': 'A-version' },
      },
    });
    const res = await collectFacts(deps, WS, PR_ID);
    expect(res.facts.docs.map((d) => d.path)).toEqual(['a-only.md', 'shared.md', 'b-only.md']);
    expect(res.facts.docs.find((d) => d.path === 'shared.md')!.text).toBe('A-version');
    expect(state.forRunCalls).toEqual(['agent-a', 'agent-b']);
    expect(status(res, 'project_context').status).toBe('used');
  });
});
