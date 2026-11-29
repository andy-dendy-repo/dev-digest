import { describe, it, expect } from 'vitest';
import { applyBudget, stripTemplate, type BudgetInput } from '../src/modules/intent/budget.js';

/**
 * M3 Step 11 — per-source caps + a TOTAL prompt budget (spec §1, plan Decisions).
 *
 * Assumed contract of `src/modules/intent/budget.ts` (pure, no I/O):
 *
 *   type BudgetInput = {
 *     title: string;
 *     description: string;
 *     issues: { id: string; title: string; body: string }[];
 *     docs: { id: string; ref: string; text: string }[];
 *     files: { path: string; additions: number; deletions: number; patch: string }[];
 *   };                                    // = reviewer-core `IntentPromptInput` without `missing`
 *   applyBudget(input: BudgetInput): { input: BudgetInput; truncated: string[] }
 *     - `input`: the same shape with the caps applied (nothing is mutated)
 *     - `truncated`: ids of the sources that lost content: 'description', 'issue-N', 'doc-N', 'files'
 *   stripTemplate(text: string): string   // newline-joined meaningful lines
 *
 * Caps: description 6000; issue body 3000; docs 24000 chars in total; <= 100 files x <= 20 hunks;
 * TOTAL 60_000 chars. Cut order when over TOTAL: hunk headers -> files -> description -> issues -> plans.
 * Test patches hold only `@@` header lines, so "size" = path + patch chars is unambiguous.
 */

const header = (i: number) => `@@ -${i},3 +${i},4 @@ function fn${i}() {`;
const patchOf = (hunks: number) => Array.from({ length: hunks }, (_, i) => header(i + 1)).join('\n');
const countHunks = (patch: string) => patch.split('\n').filter((l) => l.startsWith('@@')).length;

const empty: BudgetInput = { title: 'T', description: '', issues: [], docs: [], files: [] };

const sizeOf = (i: BudgetInput) =>
  i.title.length +
  i.description.length +
  i.issues.reduce((n, x) => n + x.title.length + x.body.length, 0) +
  i.docs.reduce((n, x) => n + x.text.length, 0) +
  i.files.reduce((n, f) => n + f.path.length + f.patch.length, 0);

describe('applyBudget: per-source caps', () => {
  it('leaves an input under every cap untouched and reports nothing truncated', () => {
    const input: BudgetInput = {
      title: 'Add rate limiting',
      description: 'Adds rate limiting to the public API.',
      issues: [{ id: 'issue-1', title: 'Rate limit', body: 'Short body' }],
      docs: [{ id: 'doc-1', ref: 'specs/rl.md', text: 'The plan.' }],
      files: [{ path: 'src/a.ts', additions: 1, deletions: 0, patch: patchOf(3) }],
    };
    const out = applyBudget(input);
    expect(out.input).toEqual(input);
    expect(out.truncated).toEqual([]);
  });

  it('description <= 6000 chars and an issue body <= 3000 chars; the cut sources are marked truncated', () => {
    const input: BudgetInput = {
      ...empty,
      description: 'd'.repeat(9000),
      issues: [
        { id: 'issue-1', title: 'Big', body: 'b'.repeat(8000) },
        { id: 'issue-2', title: 'Small', body: 'fits' },
      ],
    };
    const out = applyBudget(input);
    expect(out.input.description.length).toBeLessThanOrEqual(6000);
    expect(out.input.issues[0]!.body.length).toBeLessThanOrEqual(3000);
    expect(out.input.issues[1]!.body).toBe('fits');
    expect(out.truncated).toEqual(expect.arrayContaining(['description', 'issue-1']));
    expect(out.truncated).not.toContain('issue-2');
    // the input object is not mutated
    expect(input.description.length).toBe(9000);
  });

  it('docs share 24000 chars: earlier (higher priority) docs win, every shortened doc is marked truncated', () => {
    const docs = [1, 2, 3, 4, 5].map((n) => ({ id: `doc-${n}`, ref: `specs/${n}.md`, text: `${n}`.repeat(10_000) }));
    const out = applyBudget({ ...empty, docs });

    const total = out.input.docs.reduce((n, d) => n + d.text.length, 0);
    expect(total).toBeLessThanOrEqual(24_000);
    expect(out.input.docs[0]!.text).toBe(docs[0]!.text); // the first plan is intact
    for (const d of docs) {
      const kept = out.input.docs.find((x) => x.id === d.id);
      const shortened = !kept || kept.text.length < d.text.length;
      expect(out.truncated.includes(d.id), d.id).toBe(shortened);
    }
    expect(out.truncated.length).toBeGreaterThan(0);
  });

  it('files: <= 100 files and <= 20 hunk headers per file; the cut is marked on `files`', () => {
    const files = Array.from({ length: 150 }, (_, i) => ({
      path: `src/f${i}.ts`,
      additions: 1,
      deletions: 1,
      patch: patchOf(30),
    }));
    const out = applyBudget({ ...empty, files });
    expect(out.input.files).toHaveLength(100);
    expect(out.input.files.map((f) => f.path)).toEqual(files.slice(0, 100).map((f) => f.path));
    for (const f of out.input.files) expect(countHunks(f.patch)).toBeLessThanOrEqual(20);
    expect(out.truncated).toContain('files');
  });
});

describe('applyBudget: TOTAL 60_000 chars and the cut order', () => {
  it('cuts hunk headers first; description, issues and plans survive intact', () => {
    const issues = [1, 2, 3].map((n) => ({ id: `issue-${n}`, title: `Issue ${n}`, body: 'i'.repeat(3000) }));
    const docs = [1, 2].map((n) => ({ id: `doc-${n}`, ref: `specs/${n}.md`, text: 'p'.repeat(12_000) })); // 24000 in total
    const files = Array.from({ length: 100 }, (_, i) => ({ path: `src/f${i}.ts`, additions: 1, deletions: 1, patch: patchOf(20) }));
    const input: BudgetInput = { title: 'T', description: 'x'.repeat(6000), issues, docs, files };
    expect(sizeOf(input)).toBeGreaterThan(60_000);

    const out = applyBudget(input);

    expect(sizeOf(out.input)).toBeLessThanOrEqual(60_000);
    // plans, issues and the description are untouched when only hunks had to go
    expect(out.input.docs).toEqual(docs);
    expect(out.input.issues).toEqual(issues);
    expect(out.input.description).toBe(input.description);
    expect(out.truncated).not.toContain('doc-1');
    expect(out.truncated).not.toContain('doc-2');
    expect(out.truncated).not.toContain('description');
    expect(out.truncated.filter((id) => id.startsWith('issue-'))).toEqual([]);
    // hunk headers were what was cut; all 100 files (paths) are still listed
    expect(out.input.files).toHaveLength(100);
    const hunks = out.input.files.reduce((n, f) => n + countHunks(f.patch), 0);
    expect(hunks).toBeLessThan(2000);
    expect(out.truncated).toContain('files');
  });

  it('when headers are not enough, whole files are dropped next — still keeping plans and description', () => {
    const longDir = 'src/' + 'deep/'.repeat(80); // ~400-char paths: 100 of them are ~40k chars on their own
    const files = Array.from({ length: 100 }, (_, i) => ({ path: `${longDir}f${i}.ts`, additions: 1, deletions: 1, patch: patchOf(5) }));
    const docs = [1, 2].map((n) => ({ id: `doc-${n}`, ref: `specs/${n}.md`, text: 'p'.repeat(12_000) }));
    const input: BudgetInput = {
      title: 'T',
      description: 'x'.repeat(6000),
      issues: [1, 2, 3].map((n) => ({ id: `issue-${n}`, title: `I${n}`, body: 'i'.repeat(3000) })),
      docs,
      files,
    };

    const out = applyBudget(input);

    expect(sizeOf(out.input)).toBeLessThanOrEqual(60_000);
    expect(out.input.files.length).toBeLessThan(100);
    expect(out.input.docs).toEqual(docs);
    expect(out.input.description).toBe(input.description);
    expect(out.truncated).toContain('files');
  });
});

describe('applyBudget: TOTAL cut order beyond files (description → issues → plans)', () => {
  // No files at all, so hunks/files cannot absorb the overflow: a huge title (never cut) pushes the
  // total over 60_000 by exactly `over` chars, and only description, issues and plans can give way.
  const build = (over: number): BudgetInput => {
    const base: BudgetInput = {
      title: '',
      description: 'x'.repeat(6000),
      issues: [1, 2, 3].map((n) => ({ id: `issue-${n}`, title: `I${n}`, body: 'i'.repeat(3000) })),
      docs: [1, 2].map((n) => ({ id: `doc-${n}`, ref: `specs/${n}.md`, text: 'p'.repeat(12_000) })),
      files: [],
    };
    return { ...base, title: 'T'.repeat(60_000 + over - sizeOf(base)) };
  };
  const issueIds = (t: string[]) => t.filter((id) => id.startsWith('issue-'));
  const docIds = (t: string[]) => t.filter((id) => id.startsWith('doc-'));

  it('a small overflow shortens only the description', () => {
    const input = build(2000);
    expect(sizeOf(input)).toBe(62_000);

    const out = applyBudget(input);

    expect(sizeOf(out.input)).toBeLessThanOrEqual(60_000);
    expect(out.input.description.length).toBe(4000);
    expect(out.input.issues).toEqual(input.issues);
    expect(out.input.docs).toEqual(input.docs);
    expect(out.input.title).toBe(input.title);
    expect(out.truncated).toContain('description');
    expect(issueIds(out.truncated)).toEqual([]);
    expect(docIds(out.truncated)).toEqual([]);
  });

  it('when the description is gone, issue bodies are cut next, lowest priority (last) first; plans stay intact', () => {
    const input = build(10_000); // 6000 description + 4000 of issue bodies
    const out = applyBudget(input);

    expect(sizeOf(out.input)).toBeLessThanOrEqual(60_000);
    expect(out.input.description).toBe('');
    expect(out.input.issues.map((i) => i.body.length)).toEqual([3000, 2000, 0]);
    expect(out.input.docs).toEqual(input.docs);
    expect(out.truncated).toEqual(expect.arrayContaining(['description', 'issue-3', 'issue-2']));
    expect(out.truncated).not.toContain('issue-1');
    expect(docIds(out.truncated)).toEqual([]);
  });

  it('plans are cut last, only after the description and every issue body are gone', () => {
    const input = build(6000 + 9000 + 5000);
    const out = applyBudget(input);

    expect(sizeOf(out.input)).toBeLessThanOrEqual(60_000);
    expect(out.input.description).toBe('');
    expect(out.input.issues.every((i) => i.body === '')).toBe(true);
    expect(out.input.docs.reduce((n, d) => n + d.text.length, 0)).toBe(24_000 - 5000);
    expect(out.truncated).toEqual(expect.arrayContaining(['description', 'issue-1', 'issue-2', 'issue-3', 'doc-2']));
    expect(out.truncated).not.toContain('doc-1');
  });
});

describe('stripTemplate', () => {
  it('removes HTML comments (also multi-line), checkbox lines, headings and blank lines', () => {
    const body = [
      '<!-- Thanks for the PR! -->',
      '## Summary',
      'Adds rate limiting.',
      '',
      '- [ ] Tests added',
      '* [x] Docs updated',
      '- [X] Changelog',
      '### Notes',
      'Uses a token bucket.',
      '<!--',
      'multi-line',
      'comment',
      '-->',
      '   ',
      '- a plain bullet stays',
      'Closes #471',
    ].join('\n');

    const lines = stripTemplate(body)
      .split('\n')
      .map((l) => l.trim());

    expect(lines).toEqual(['Adds rate limiting.', 'Uses a token bucket.', '- a plain bullet stays', 'Closes #471']);
  });

  it('returns an empty string for an all-boilerplate body', () => {
    expect(stripTemplate('<!-- x -->\n## Title\n- [ ] a\n\n')).toBe('');
  });
});
