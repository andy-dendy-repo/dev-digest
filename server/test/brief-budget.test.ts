import { describe, it, expect } from 'vitest';
import type { SmartDiffRole } from '@devdigest/shared';
import { TiktokenTokenizer } from '../src/adapters/tokenizer/index.js';
import { fitToBudget } from '../src/modules/brief/budget.js';
import { INTENT, MARK, PATCH, blastResponse } from './helpers/brief.js';

/**
 * SPEC-02 T4 [TDD] — input budget (AC-38, AC-39, AC-40, AC-32), with the REAL cl100k tokenizer (hermetic, no network).
 *
 * ASSUMED API (src/modules/brief/budget.ts):
 *   fitToBudget(facts, countTokens, budget = 8000) ->
 *     | { ok: true;  messages: ChatMessage[]; sections: { id: string; text: string }[];
 *         statuses: { input: BriefInputName; status: 'used'|'truncated'|'empty'|...; tokens: number }[]; totalTokens: number }
 *     | { ok: false; reason: 'input_too_large' }
 *   `facts` = the `facts` object of collectFacts (see brief-facts.test.ts): files already in Smart Diff order;
 *   `blast.downstream` already ranked (highest first). `statuses` covers at least the inputs present in `facts`.
 *   Section ids (shared with reviewer-core's buildBriefPrompt): title, description, linked_issue, intent,
 *   blast_radius, diff_stats, `doc:<safeDocLabel(path)>`. A cut section ends with `[truncated]`.
 */

const tokenizer = new TiktokenTokenizer();
const tok = (t: string) => tokenizer.count(t);

/** Text of about `tokens` cl100k tokens made of distinct words `<tag>0 <tag>1 …` (never compressible). */
function bulk(tag: string, tokens: number): string {
  const parts: string[] = [];
  let next = 0;
  let n = 0;
  while (n < tokens) {
    parts.push(Array.from({ length: 50 }, (_, k) => `${tag}${next + k}`).join(' '));
    next += 50;
    n = tok(parts.join(' '));
  }
  return parts.join(' ');
}

const ROLES: SmartDiffRole[] = ['core', 'tests', 'wiring', 'docs', 'boilerplate'];

/** `n` files, already in Smart Diff order (roles non-decreasing), each +2/-1, with a patch that must never be sent. */
function files(n: number, short = false) {
  return Array.from({ length: n }, (_, i) => ({
    path: short ? `src/f${i}.ts` : `pkg/area/file_${i}_end.ts`,
    additions: 2,
    deletions: 1,
    role: ROLES[Math.min(ROLES.length - 1, Math.floor((i / n) * ROLES.length))]!,
    patch: PATCH,
  }));
}

function makeFacts(over: Record<string, unknown> = {}) {
  return {
    title: 'Add rate limiting TITLE_END',
    description: 'Short description. DESC_END',
    linkedIssue: { title: 'Rate limit issue ISSUETITLE_END', body: 'Short issue body. ISSUEBODY_END' },
    intent: INTENT,
    blast: blastResponse(),
    files: files(5),
    docs: [] as { path: string; text: string }[],
    ...over,
  };
}

type Ok = Extract<ReturnType<typeof fitToBudget>, { ok: true }>;
function fit(over: Record<string, unknown> = {}): Ok {
  const res = fitToBudget(makeFacts(over) as never, tok);
  if (!res.ok) throw new Error(`expected a fit, got ${res.reason}`);
  return res;
}
const section = (res: Ok, id: string) => res.sections.find((s) => s.id === id);
const statusOf = (res: Ok, input: string) => (res.statuses as { input: string; status: string }[]).find((s) => s.input === input)?.status;
const countedTotal = (res: Ok) => res.messages.reduce((n, m) => n + tok(m.content), 0);
const docSections = (res: Ok) => res.sections.filter((s) => s.id.startsWith('doc:'));

describe('fitToBudget: within budget', () => {
  it('a small PR is sent whole: nothing truncated, every input used', () => {
    const res = fit({ docs: [{ path: 'specs/one.md', text: 'The plan. DOC1_END' }] });
    expect(res.totalTokens).toBeLessThanOrEqual(8000);
    expect(res.sections.map((s) => s.id)).toEqual(
      expect.arrayContaining(['title', 'description', 'linked_issue', 'intent', 'blast_radius', 'diff_stats', 'doc:specs/one.md']),
    );
    for (const input of ['description', 'linked_issue', 'blast_radius', 'diff_stats', 'project_context']) {
      expect(statusOf(res, input), input).toBe('used');
    }
    for (const s of res.sections) expect(s.text, s.id).not.toContain('[truncated]');
  });
});

describe('fitToBudget: AC-38, AC-39 cut order', () => {
  it('300 files and a 20,000-token spec → total <= 8,000, project_context truncated, docs removed last-first', () => {
    const res = fit({
      files: files(300, true),
      docs: [
        { path: 'specs/one.md', text: `${bulk('docw', 10_000)} DOC1_END` },
        { path: 'specs/two.md', text: `${bulk('docw', 10_000)} DOC2_END` },
      ],
    });
    expect(res.totalTokens).toBeLessThanOrEqual(8000);
    expect(countedTotal(res)).toBeLessThanOrEqual(8000);
    expect(statusOf(res, 'project_context')).toBe('truncated');
    // the last document goes first
    expect(res.sections.map((s) => s.id)).not.toContain('doc:specs/two.md');
    expect(docSections(res).some((s) => s.text.includes('DOC2_END'))).toBe(false);
    // the file list was not touched: docs were enough
    expect(statusOf(res, 'diff_stats')).toBe('used');
    expect(section(res, 'diff_stats')!.text).not.toMatch(/more files/);
  });

  it('moderate overflow: only the docs are cut (last whole doc dropped); issue body and description are untouched', () => {
    const issueBody = `${bulk('issuew', 1200)} ISSUEBODY_END`;
    const res = fit({
      linkedIssue: { title: 'Rate limit issue ISSUETITLE_END', body: issueBody },
      docs: [
        { path: 'specs/one.md', text: `${bulk('docw', 3500)} DOC1_END` },
        { path: 'specs/two.md', text: `${bulk('docw', 3500)} DOC2_END` },
      ],
    });
    expect(res.totalTokens).toBeLessThanOrEqual(8000);
    expect(res.sections.map((s) => s.id)).not.toContain('doc:specs/two.md');
    expect(section(res, 'doc:specs/one.md')!.text).toContain('DOC1_END');
    expect(section(res, 'doc:specs/one.md')!.text).not.toContain('[truncated]');
    expect(statusOf(res, 'project_context')).toBe('truncated');
    expect(section(res, 'linked_issue')!.text).toContain('ISSUEBODY_END');
    expect(statusOf(res, 'linked_issue')).toBe('used');
    expect(section(res, 'description')!.text).toContain('DESC_END');
    expect(statusOf(res, 'description')).toBe('used');
  });

  it('docs alone are not enough: every doc is cut away first, then the issue body is cut from its end', () => {
    const res = fit({
      linkedIssue: { title: 'Rate limit issue ISSUETITLE_END', body: `${bulk('issuew', 9000)} ISSUEBODY_END` },
      docs: [
        { path: 'specs/one.md', text: bulk('docw', 1000) },
        { path: 'specs/two.md', text: bulk('docw', 1000) },
      ],
    });
    expect(res.totalTokens).toBeLessThanOrEqual(8000);
    // no document text is left (the issue body is touched only once the docs cannot give more)
    expect(docSections(res).some((s) => /docw\d/.test(s.text))).toBe(false);
    expect(statusOf(res, 'project_context')).toBe('truncated');
    const issue = section(res, 'linked_issue')!.text;
    expect(issue).toContain('[truncated]');
    expect(issue).toContain('ISSUETITLE_END'); // the issue title is never cut
    expect(issue).not.toContain('ISSUEBODY_END'); // cut from its end
    expect(issue).toContain('issuew0 '); // the start of the body is kept
    expect(statusOf(res, 'linked_issue')).toBe('truncated');
    // later steps untouched
    expect(section(res, 'description')!.text).toContain('DESC_END');
    expect(statusOf(res, 'diff_stats')).toBe('used');
  });

  it('callers are removed from the lowest-ranked symbol group upward; the changed-symbol list is never cut', () => {
    // callers per group so that one group is ~2,500 tokens (self-calibrated: no guess about the line cost)
    let perGroup = 0;
    while (tok(Array.from({ length: perGroup }, (_, i) => `g1caller${i} — src/g1/c${i}.ts:${i + 1}`).join('\n')) < 2500) perGroup++;
    const group = (n: number, rank: number) => ({
      symbol: `sym${n}`,
      callers: Array.from({ length: perGroup }, (_, i) => ({ name: `g${n}caller${i}`, file: `src/g${n}/c${i}.ts`, line: i + 1 })),
      endpoints_affected: [],
      crons_affected: [],
      rank,
      truncated: false,
    });
    const res = fit({
      description: `${bulk('descw', 3000)} DESC_END`,
      blast: blastResponse({
        changed_symbols: [1, 2, 3].map((n) => ({ name: `sym${n}`, file: `src/sym${n}.ts`, kind: 'function' })),
        downstream: [group(1, 0.9), group(2, 0.5), group(3, 0.1)],
        summary: 'BLASTSUMMARY_END 3 symbols',
      }),
    });
    expect(res.totalTokens).toBeLessThanOrEqual(8000);
    const blast = section(res, 'blast_radius')!.text;
    expect(statusOf(res, 'blast_radius')).toBe('truncated');
    expect(blast).not.toMatch(/g3caller\d/); // lowest rank: gone
    const g1 = (blast.match(/g1caller\d+/g) ?? []).length;
    const g2 = (blast.match(/g2caller\d+/g) ?? []).length;
    expect(g1).toBe(perGroup); // the top-ranked group is whole
    expect(g2).toBeLessThan(perGroup); // the next one had to give too (one group is not enough)
    // never cut: summary line and every changed symbol
    expect(blast).toContain('BLASTSUMMARY_END');
    for (const n of [1, 2, 3]) expect(blast).toContain(`sym${n}`);
    // docs/issue were not involved, and the description (a later step) is intact
    expect(section(res, 'description')!.text).toContain('DESC_END');
    expect(statusOf(res, 'diff_stats')).toBe('used');
  });

  it('files are removed from the end of Smart Diff order with a "+K more files" line; the never-cut parts stay', () => {
    const res = fit({
      files: files(600),
      blast: blastResponse({ changed_symbols: [{ name: 'rateLimitSymbol', file: 'src/limiter.ts', kind: 'function' }], summary: 'BLASTSUMMARY_END' }),
    });
    expect(res.totalTokens).toBeLessThanOrEqual(8000);
    expect(countedTotal(res)).toBeLessThanOrEqual(8000);

    const stats = section(res, 'diff_stats')!.text;
    expect(statusOf(res, 'diff_stats')).toBe('truncated');
    const kept = [...stats.matchAll(/file_(\d+)_end/g)].map((m) => Number(m[1]));
    expect(kept.length).toBeGreaterThan(0);
    expect(kept.length).toBeLessThan(600);
    expect([...kept].sort((a, b) => a - b)).toEqual(Array.from({ length: kept.length }, (_, i) => i)); // a prefix of the order
    const more = /\+(\d+) more files/.exec(stats);
    expect(more).not.toBeNull();
    expect(Number(more![1])).toBe(600 - kept.length);
    // totals cover every file, kept or not: +1200 / -600
    expect(stats).toContain('1200');
    expect(stats).toContain('600');

    // never cut
    expect(section(res, 'title')!.text).toContain('TITLE_END');
    expect(section(res, 'linked_issue')!.text).toContain('ISSUETITLE_END');
    expect(section(res, 'intent')!.text).toContain(INTENT.intent);
    expect(section(res, 'blast_radius')!.text).toContain('BLASTSUMMARY_END');
    expect(section(res, 'blast_radius')!.text).toContain('rateLimitSymbol');
    // earlier steps do not touch what is still small
    expect(section(res, 'description')!.text).toContain('DESC_END');
  });
});

describe('fitToBudget: AC-40 over budget after every cut', () => {
  it('over budget after every cut (never-cut residue incl. changed symbols + issue title) → input_too_large, 0 calls', () => {
    const res = fitToBudget(
      makeFacts({
        linkedIssue: { title: bulk('titlew', 5000), body: 'body' },
        blast: blastResponse({
          changed_symbols: Array.from({ length: 600 }, (_, i) => ({ name: `symbolWithAVeryLongDescriptiveName_${i}_${bulk('s', 4)}`, file: `src/dir/file_${i}.ts`, kind: 'function' })),
          downstream: [],
        }),
        docs: [{ path: 'specs/one.md', text: bulk('docw', 500) }],
      }) as never,
      tok,
    );
    expect(res).toEqual({ ok: false, reason: 'input_too_large' });
  });

  it('a giant title alone → input_too_large', () => {
    expect(fitToBudget(makeFacts({ title: bulk('titlew', 9000) }) as never, tok)).toEqual({ ok: false, reason: 'input_too_large' });
  });
});

describe('fitToBudget: AC-32 no diff text', () => {
  it('sections never contain patch text', () => {
    const res = fit({ docs: [{ path: 'specs/one.md', text: 'The plan.' }] });
    const everything = [...res.sections.map((s) => s.text), ...res.messages.map((m) => m.content)].join('\n');
    for (const forbidden of ['@@', MARK.hunkCtx, MARK.addedLine, MARK.contextLine]) {
      expect(everything, forbidden).not.toContain(forbidden);
    }
    // the file list itself is there
    expect(section(res, 'diff_stats')!.text).toContain('file_0_end.ts');
  });
});
