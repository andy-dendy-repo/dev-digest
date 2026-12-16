import { describe, it, expect } from 'vitest';
import type { PrBriefAnswer } from '@devdigest/shared';
import { normalizePath, truncateWords, validateAnswer } from '../src/modules/brief/answer.js';

/**
 * SPEC-02 T3 [TDD] — answer validation (AC-43…AC-49), plus plan amendment 4 (focus paths are normalised).
 * Pure functions; no I/O.
 *
 * ASSUMED API (src/modules/brief/answer.ts):
 *   normalizePath(path): string                 // strips ONE leading './' or '/'
 *   truncateWords(text, max): string            // cut at the last whitespace <= max, append '…'; result <= max chars
 *   validateAnswer(answer: PrBriefAnswer, allowed: ReadonlySet<string>)
 *     -> { summary, risks: Risk[], review_focus: {file,line,reason}[], dropped: { risks, risk_refs, review_focus } }
 *   `allowed` = changed paths (+ blast symbol/caller files only when blast was used): built by collectFacts.
 *   `dropped.risks` / `dropped.review_focus` include items discarded by the caps (AC-48).
 */

const risk = (over: Partial<PrBriefAnswer['risks'][number]> = {}): PrBriefAnswer['risks'][number] => ({
  kind: 'security',
  title: 'A risk',
  explanation: 'Because.',
  severity: 'medium',
  file_refs: ['src/a.ts'],
  ...over,
});
const focus = (over: Partial<PrBriefAnswer['review_focus'][number]> = {}) => ({
  file: 'src/a.ts',
  line: 3,
  reason: 'Read this',
  ...over,
});
const answer = (over: Partial<PrBriefAnswer> = {}): PrBriefAnswer => ({
  summary: 'Adds rate limiting.',
  risks: [],
  review_focus: [],
  ...over,
});
const ALLOWED = new Set(['src/a.ts', 'src/b.ts']);

/** `n` words, each "wNNN" + space: easy to cut at a boundary. */
const words = (chars: number) => {
  let s = '';
  for (let i = 0; s.length < chars; i++) s += `w${String(i).padStart(3, '0')} `;
  return s.slice(0, chars);
};

describe('normalizePath / truncateWords', () => {
  it('strips one leading ./ or /; leaves other paths alone', () => {
    expect(normalizePath('./src/a.ts')).toBe('src/a.ts');
    expect(normalizePath('/src/a.ts')).toBe('src/a.ts');
    expect(normalizePath('src/a.ts')).toBe('src/a.ts');
    expect(normalizePath('SRC/a.ts')).toBe('SRC/a.ts');
  });

  it('cuts at a word boundary with … and keeps short text unchanged', () => {
    expect(truncateWords('short text', 100)).toBe('short text');
    expect(truncateWords('aaa bbb ccc', 9)).toBe('aaa bbb…');
  });
});

describe('validateAnswer: risk file references (AC-43, AC-44, AC-45)', () => {
  it('keeps ./src/a.ts and /src/a.ts normalised; removes SRC/a.ts (case) and src/a.js (extension)', () => {
    const out = validateAnswer(
      answer({ risks: [risk({ file_refs: ['./src/a.ts', '/src/b.ts:7', 'SRC/a.ts', 'src/a.js', 'src/zzz.ts'] })] }),
      ALLOWED,
    );
    expect(out.risks).toHaveLength(1);
    expect(out.risks[0]!.file_refs).toEqual(['src/a.ts', 'src/b.ts:7']);
    expect(out.dropped).toEqual({ risks: 0, risk_refs: 3, review_focus: 0 });
  });

  it('removes src/a.ts:0, src/a.ts:9-3 and src/a.ts#L5; keeps path, path:N and path:N-M', () => {
    const out = validateAnswer(
      answer({
        risks: [risk({ file_refs: ['src/a.ts:0', 'src/a.ts:9-3', 'src/a.ts#L5', 'src/a.ts:5-9', 'src/a.ts:3', 'src/a.ts'] })],
      }),
      ALLOWED,
    );
    expect(out.risks[0]!.file_refs).toEqual(['src/a.ts:5-9', 'src/a.ts:3', 'src/a.ts']);
    expect(out.dropped.risk_refs).toBe(3);
  });

  it('a risk whose refs were all removed is dropped; the others keep their order', () => {
    const out = validateAnswer(
      answer({
        risks: [
          risk({ title: 'first' }),
          risk({ title: 'invented', file_refs: ['src/ghost.ts', 'src/a.ts:0'] }),
          risk({ title: 'no refs at all', file_refs: [] }),
          risk({ title: 'last', file_refs: ['src/b.ts'] }),
        ],
      }),
      ALLOWED,
    );
    expect(out.risks.map((r) => r.title)).toEqual(['first', 'last']);
    expect(out.dropped.risks).toBe(2);
  });

  it('a caller file is kept only when it is in the allowed set (blast was used); otherwise removed', () => {
    const a = answer({ risks: [risk({ file_refs: ['src/caller.ts:12', 'src/a.ts'] })] });
    const withBlast = validateAnswer(a, new Set(['src/a.ts', 'src/caller.ts']));
    expect(withBlast.risks[0]!.file_refs).toEqual(['src/caller.ts:12', 'src/a.ts']);
    const withoutBlast = validateAnswer(a, new Set(['src/a.ts']));
    expect(withoutBlast.risks[0]!.file_refs).toEqual(['src/a.ts']);
    expect(withoutBlast.dropped.risk_refs).toBe(1);
  });
});

describe('validateAnswer: review focus (AC-46)', () => {
  it('focus item `./src/a.ts` and `/src/a.ts` → kept and stored as `src/a.ts`', () => {
    const out = validateAnswer(
      answer({ review_focus: [focus({ file: './src/a.ts', line: 4 }), focus({ file: '/src/a.ts', line: 9, reason: 'second' })] }),
      ALLOWED,
    );
    expect(out.review_focus).toEqual([
      { file: 'src/a.ts', line: 4, reason: 'Read this' },
      { file: 'src/a.ts', line: 9, reason: 'second' },
    ]);
    expect(out.dropped.review_focus).toBe(0);
  });

  it('focus item `SRC/a.ts` → dropped', () => {
    const out = validateAnswer(answer({ review_focus: [focus({ file: 'SRC/a.ts' })] }), ALLOWED);
    expect(out.review_focus).toEqual([]);
    expect(out.dropped.review_focus).toBe(1);
  });

  it('drops line 0, 2.5, a negative line and a file outside the allowed set; keeps the rest in order', () => {
    const out = validateAnswer(
      answer({
        review_focus: [
          focus({ line: 0, reason: 'zero' }),
          focus({ line: 2.5, reason: 'fraction' }),
          focus({ line: -4, reason: 'negative' }),
          focus({ file: 'src/ghost.ts', reason: 'ghost' }),
          focus({ line: 1, reason: 'ok-1' }),
          focus({ file: 'src/b.ts', line: 40, reason: 'ok-2' }),
        ],
      }),
      ALLOWED,
    );
    expect(out.review_focus.map((f) => f.reason)).toEqual(['ok-1', 'ok-2']);
    expect(out.dropped.review_focus).toBe(4);
  });
});

describe('validateAnswer: caps (AC-47, AC-48)', () => {
  it('12 risks → 6 kept in order, 6 counted as dropped', () => {
    const risks = Array.from({ length: 12 }, (_, i) => risk({ title: `t${i}` }));
    const out = validateAnswer(answer({ risks }), ALLOWED);
    expect(out.risks.map((r) => r.title)).toEqual(['t0', 't1', 't2', 't3', 't4', 't5']);
    expect(out.dropped.risks).toBe(6);
  });

  it('10 focus items → 8 kept in order, 2 counted as dropped', () => {
    const review_focus = Array.from({ length: 10 }, (_, i) => focus({ line: i + 1, reason: `r${i}` }));
    const out = validateAnswer(answer({ review_focus }), ALLOWED);
    expect(out.review_focus.map((f) => f.reason)).toEqual(['r0', 'r1', 'r2', 'r3', 'r4', 'r5', 'r6', 'r7']);
    expect(out.dropped.review_focus).toBe(2);
  });

  it('caps apply after validation: invalid items do not use up slots, and every cut is counted once', () => {
    const risks = [
      ...Array.from({ length: 4 }, (_, i) => risk({ title: `bad${i}`, file_refs: ['src/ghost.ts'] })),
      ...Array.from({ length: 8 }, (_, i) => risk({ title: `ok${i}` })),
    ];
    const out = validateAnswer(answer({ risks }), ALLOWED);
    expect(out.risks.map((r) => r.title)).toEqual(['ok0', 'ok1', 'ok2', 'ok3', 'ok4', 'ok5']);
    expect(out.dropped.risks).toBe(6); // 4 invalid + 2 over the cap

    const focusItems = [
      ...Array.from({ length: 3 }, (_, i) => focus({ line: 0, reason: `bad${i}` })),
      ...Array.from({ length: 8 }, (_, i) => focus({ line: i + 1, reason: `ok${i}` })),
    ];
    const f = validateAnswer(answer({ review_focus: focusItems }), ALLOWED);
    expect(f.review_focus).toHaveLength(8);
    expect(f.review_focus[0]!.reason).toBe('ok0');
    expect(f.dropped.review_focus).toBe(3);
  });
});

describe('validateAnswer: text caps (AC-49)', () => {
  it('a 700-char summary is cut at a word boundary with … and is <= 600 chars', () => {
    const summary = words(700);
    const out = validateAnswer(answer({ summary }), ALLOWED);
    expect(out.summary.length).toBeLessThanOrEqual(600);
    expect(out.summary.endsWith('…')).toBe(true);
    const head = out.summary.slice(0, -1);
    expect(summary.startsWith(head)).toBe(true);
    expect(summary[head.length]).toBe(' '); // cut exactly at a space, never inside a word
    expect(head.length).toBeGreaterThan(500);
  });

  it('title 120, explanation 1,000 and focus reason 300 are capped the same way; text within the cap is untouched', () => {
    const out = validateAnswer(
      answer({
        summary: words(600),
        risks: [risk({ title: words(200), explanation: words(1500) }), risk({ title: 'short', explanation: 'short too' })],
        review_focus: [focus({ reason: words(400) }), focus({ line: 5, reason: 'short reason' })],
      }),
      ALLOWED,
    );
    expect(out.summary).toBe(words(600).slice(0, 600)); // exactly at the cap: unchanged
    expect(out.risks[0]!.title.length).toBeLessThanOrEqual(120);
    expect(out.risks[0]!.title.endsWith('…')).toBe(true);
    expect(out.risks[0]!.explanation.length).toBeLessThanOrEqual(1000);
    expect(out.risks[0]!.explanation.endsWith('…')).toBe(true);
    expect(out.review_focus[0]!.reason.length).toBeLessThanOrEqual(300);
    expect(out.review_focus[0]!.reason.endsWith('…')).toBe(true);
    expect(out.risks[1]).toMatchObject({ title: 'short', explanation: 'short too' });
    expect(out.review_focus[1]!.reason).toBe('short reason');
  });

  it('a clean answer reports zero drops', () => {
    const out = validateAnswer(answer({ risks: [risk()], review_focus: [focus()] }), ALLOWED);
    expect(out.dropped).toEqual({ risks: 0, risk_refs: 0, review_focus: 0 });
  });
});
