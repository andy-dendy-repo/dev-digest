import { describe, expect, it } from 'vitest';
import {
  bySeverity,
  capText,
  clip,
  limit,
  location,
  shapeFinding,
  truncationNotice,
} from '../src/format.js';
import { finding } from './helpers/fixtures.js';
import type { ApiFinding } from '../src/contracts.js';

describe('location', () => {
  it('collapses a single-line range', () => {
    expect(location('src/app.ts', 42, 42)).toBe('src/app.ts:42');
  });

  it('keeps a multi-line range', () => {
    expect(location('src/app.ts', 42, 48)).toBe('src/app.ts:42-48');
  });

  it('does not invent a range when end precedes start', () => {
    expect(location('src/app.ts', 42, 0)).toBe('src/app.ts:42');
  });
});

describe('clip', () => {
  it('leaves text within the limit untouched', () => {
    expect(clip('short')).toBe('short');
  });

  it('marks what it cut, so the model knows there was more', () => {
    const clipped = clip('a'.repeat(500));
    expect(clipped).toMatch(/… \(truncated\)$/);
    expect(clipped.length).toBeLessThan(500);
  });
});

describe('bySeverity', () => {
  it('sorts worst first and parks unknown severities at the end', () => {
    const order = [
      { severity: 'SUGGESTION' },
      { severity: 'MYSTERY' },
      { severity: 'CRITICAL' },
      { severity: 'WARNING' },
    ]
      .sort(bySeverity)
      .map((f) => f.severity);
    expect(order).toEqual(['CRITICAL', 'WARNING', 'SUGGESTION', 'MYSTERY']);
  });
});

describe('shapeFinding', () => {
  const long = finding({ rationale: 'r'.repeat(900) }) as unknown as ApiFinding;

  it('concise drops ids and confidence and clips the rationale', () => {
    const shaped = shapeFinding(long, 'concise');
    expect(shaped).not.toHaveProperty('id');
    expect(shaped).not.toHaveProperty('confidence');
    expect(shaped).not.toHaveProperty('scope');
    expect(shaped.rationale).toMatch(/truncated\)$/);
    expect(shaped.location).toBe('src/app.ts:42-48');
  });

  it('detailed keeps the whole rationale and the extra fields', () => {
    const shaped = shapeFinding(long, 'detailed');
    expect(shaped.rationale).toHaveLength(900);
    expect(shaped.id).toBe('77777777-7777-4777-8777-777777777777');
    expect(shaped.confidence).toBe(0.8);
    expect(shaped.scope).toBe('diff');
  });

  it('normalises a missing suggestion to null rather than dropping the key', () => {
    const shaped = shapeFinding(finding({ suggestion: undefined }) as unknown as ApiFinding, 'concise');
    expect(shaped.suggestion).toBeNull();
  });
});

describe('limit', () => {
  it('reports the total it cut from, not the page size', () => {
    expect(limit([1, 2, 3, 4, 5], 2)).toEqual({ items: [1, 2], truncated: true, total: 5 });
  });

  it('is not truncated when the page holds everything', () => {
    expect(limit([1, 2], 2)).toEqual({ items: [1, 2], truncated: false, total: 2 });
  });
});

describe('truncation notices', () => {
  it('names the next step, not just the fact of the cut', () => {
    expect(truncationNotice(20, 97, 'Raise `limit` to see the rest.')).toBe(
      'Showing 20 of 97. Raise `limit` to see the rest.',
    );
  });

  it('capText leaves a short body alone', () => {
    expect(capText('hello', 100, 'n/a')).toBe('hello');
  });

  it('capText appends an instruction a model can still read after the cut', () => {
    const out = capText('x'.repeat(50), 10, 'Filter by severity.');
    expect(out.startsWith('x'.repeat(10))).toBe(true);
    expect(out).toContain('[Output truncated at 10 characters. Filter by severity.]');
  });
});
