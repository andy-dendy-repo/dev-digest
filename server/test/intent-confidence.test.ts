import { describe, it, expect } from 'vitest';
import type { IntentConfidence, IntentSource, MissingContext } from '@devdigest/shared';
import { codeConfidence, finalConfidence } from '../src/modules/intent/confidence.js';

/**
 * M3 Step 11 — confidence is decided by code; the model can only lower it.
 * Spec §4, plan Decisions ("min(code, model)").
 *
 * Assumed contract of `src/modules/intent/confidence.ts` (pure, no I/O):
 *
 *   codeConfidence(input: {
 *     description: string;        // RAW PR body (the function strips template boilerplate itself)
 *     sources: IntentSource[];    // every attempted issue / doc source with its status
 *     missing: MissingContext[];  // the unreadable references
 *     keyRefs: string[];          // canonical refs flagged `key` (Spec:/Plan: lines, closing keywords)
 *   }): IntentConfidence
 *
 *   finalConfidence(code: IntentConfidence, model?: IntentConfidence | null): IntentConfidence
 *     = min(code, model); an undefined / null model confidence leaves `code` unchanged.
 */

const src = (over: Partial<IntentSource>): IntentSource => ({
  id: 'issue-1',
  kind: 'issue',
  ref: 'https://github.com/acme/api/issues/12',
  status: 'used',
  chars: 100,
  ...over,
});

const LONG = 'Adds rate limiting to the public API so a single client cannot exhaust the pool. '; // > 80 chars
const base = { description: '', sources: [] as IntentSource[], missing: [] as MissingContext[], keyRefs: [] as string[] };

describe('codeConfidence', () => {
  it('high when a linked issue or a plan/doc was read (used or truncated)', () => {
    expect(codeConfidence({ ...base, sources: [src({ status: 'used' })] })).toBe('high');
    expect(codeConfidence({ ...base, sources: [src({ kind: 'repo_doc', id: 'doc-1', ref: 'specs/a.md', status: 'truncated' })] })).toBe('high');
    expect(codeConfidence({ ...base, sources: [src({ kind: 'changed_doc', id: 'doc-1', ref: 'specs/a.md' })] })).toBe('high');
    // beats a long description too
    expect(codeConfidence({ ...base, description: LONG, sources: [src({})] })).toBe('high');
  });

  it('an unavailable issue/doc does not count as read', () => {
    const unavailable = src({ status: 'unavailable', chars: 0, reason: 'issue not found or not accessible' });
    expect(codeConfidence({ ...base, sources: [unavailable] })).toBe('low');
    expect(codeConfidence({ ...base, description: LONG, sources: [unavailable] })).toBe('medium');
  });

  it('medium for a meaningful description: >= 80 chars AFTER stripping template boilerplate', () => {
    expect(codeConfidence({ ...base, description: LONG })).toBe('medium');

    // exactly 80 meaningful chars → medium; 79 → low
    expect(codeConfidence({ ...base, description: 'x'.repeat(80) })).toBe('medium');
    expect(codeConfidence({ ...base, description: 'x'.repeat(79) })).toBe('low');

    // long raw body, but it is all template: comments, headings, checkboxes
    const template = [
      '<!-- Please describe your change in detail so reviewers understand the motivation behind it -->',
      '## Description',
      '## Motivation and context',
      '- [ ] I have added tests that prove my fix is effective or that my feature works',
      '- [x] I have updated the documentation accordingly and checked the changelog entries',
      'Fixes the typo.',
    ].join('\n');
    expect(template.length).toBeGreaterThan(80);
    expect(codeConfidence({ ...base, description: template })).toBe('low');
  });

  it('low for title + files only (no description, no read sources)', () => {
    expect(codeConfidence({ ...base })).toBe('low');
  });

  it('a key reference in missing_context forces low, even with a long description or a read issue', () => {
    const missing = [{ ref: 'https://docs.example.com/plan', reason: 'requires auth' }];
    const keyRefs = ['https://docs.example.com/plan'];
    expect(codeConfidence({ ...base, description: LONG, missing, keyRefs })).toBe('low');
    expect(codeConfidence({ ...base, description: LONG, sources: [src({})], missing, keyRefs })).toBe('low');
    // a missing NON-key reference does not demote
    expect(codeConfidence({ ...base, description: LONG, sources: [src({})], missing, keyRefs: [] })).toBe('high');
  });
});

describe('finalConfidence = min(code, model)', () => {
  const levels: IntentConfidence[] = ['low', 'medium', 'high'];
  const rank = (c: IntentConfidence) => levels.indexOf(c);

  it('the model can only lower the confidence, never raise it', () => {
    for (const code of levels) {
      for (const model of levels) {
        const expected = rank(model) < rank(code) ? model : code;
        expect(finalConfidence(code, model), `code=${code} model=${model}`).toBe(expected);
      }
    }
    expect(finalConfidence('high', 'low')).toBe('low');
    expect(finalConfidence('low', 'high')).toBe('low');
  });

  it('a missing model confidence leaves the code confidence', () => {
    expect(finalConfidence('high', undefined)).toBe('high');
    expect(finalConfidence('medium', null)).toBe('medium');
    expect(finalConfidence('low', undefined)).toBe('low');
  });
});
