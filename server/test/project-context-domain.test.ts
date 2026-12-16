import { describe, it, expect } from 'vitest';
import { loadConfig } from '../src/platform/config.js';
import {
  CONTEXT_LISTING_CAP,
  DOC_TYPE_ORDER,
  SetContextAttachmentsBody,
  dedupeFirst,
  docTypeOf,
  matchesRoots,
  sortDocuments,
  splitRoots,
  validateAttachPaths,
} from '../src/modules/project-context/domain.js';

/**
 * SPEC-01 Project Context — pure domain (T2): search roots, type from path,
 * attach-path validation, ordering, cap and de-duplication. Hermetic.
 */

const DEFAULT_ROOTS = ['**/{specs,docs,insights}/**/*.md'];

describe('project-context roots (AC-1, AC-2)', () => {
  it('default roots match specs/a.md, a/docs/b/c.md, insights/x.md; reject a.txt, src/a.md', () => {
    for (const ok of ['specs/a.md', 'a/docs/b/c.md', 'insights/x.md', 'docs/specs/a.md']) {
      expect(matchesRoots(ok, DEFAULT_ROOTS), ok).toBe(true);
    }
    for (const no of ['a.txt', 'src/a.md', 'README.md', 'docs/a.txt', 'docs/a.mdx']) {
      expect(matchesRoots(no, DEFAULT_ROOTS), no).toBe(false);
    }
  });

  it('glob syntax: * stays in one segment, ? is one character, dots are literal', () => {
    expect(matchesRoots('docs/a.md', ['docs/*.md'])).toBe(true);
    expect(matchesRoots('docs/x/a.md', ['docs/*.md'])).toBe(false);
    expect(matchesRoots('docs/aXmd', ['docs/a.md'])).toBe(false);
    expect(matchesRoots('docs/a.md', ['docs/?.md'])).toBe(true);
    expect(matchesRoots('docs/ab.md', ['docs/?.md'])).toBe(false);
  });

  it('a path matching any of several roots matches', () => {
    const roots = ['rfcs/**/*.md', 'docs/*.md'];
    expect(matchesRoots('rfcs/x/y.md', roots)).toBe(true);
    expect(matchesRoots('docs/a.md', roots)).toBe(true);
    expect(matchesRoots('src/a.md', roots)).toBe(false);
  });

  it('splitRoots keeps brace commas and splits only at top-level commas', () => {
    expect(splitRoots('**/{specs,docs,insights}/**/*.md')).toEqual(DEFAULT_ROOTS);
    expect(splitRoots('rfcs/**/*.md, **/{a,b}/*.md')).toEqual(['rfcs/**/*.md', '**/{a,b}/*.md']);
  });

  it('loadConfig({}) yields the default roots; PROJECT_CONTEXT_ROOTS overrides them', () => {
    expect(loadConfig({}).projectContextRoots).toEqual(DEFAULT_ROOTS);
    expect(
      loadConfig({ PROJECT_CONTEXT_ROOTS: 'rfcs/**/*.md,docs/*.md' }).projectContextRoots,
    ).toEqual(['rfcs/**/*.md', 'docs/*.md']);
  });
});

describe('docTypeOf (AC-4, AC-70)', () => {
  it('docs/specs/a.md is specs (deepest matching segment wins)', () => {
    expect(docTypeOf('docs/specs/a.md')).toBe('specs');
    expect(docTypeOf('specs/docs/a.md')).toBe('docs');
    expect(docTypeOf('a/insights/b.md')).toBe('insights');
    expect(docTypeOf('docs/insights/specs/z.md')).toBe('specs');
  });

  it('only directory segments count, not the file name', () => {
    expect(docTypeOf('docs/specs.md')).toBe('docs');
    expect(docTypeOf('specs/insights.md')).toBe('specs');
  });

  it('custom root rfcs/**/*.md: rfcs/a.md matches and is typed docs', () => {
    expect(matchesRoots('rfcs/a.md', ['rfcs/**/*.md'])).toBe(true);
    expect(docTypeOf('rfcs/a.md')).toBe('docs');
  });
});

describe('validateAttachPaths (AC-37)', () => {
  it('accepts relative POSIX .md paths that match the roots', () => {
    expect(validateAttachPaths(['specs/a.md', 'docs/x/y.md'], DEFAULT_ROOTS)).toEqual([]);
    expect(validateAttachPaths([], DEFAULT_ROOTS)).toEqual([]);
  });

  it('rejects /abs.md, a/../b.md, a\\b.md, x.mdx, src/a.md and returns the offenders in input order', () => {
    const bad = ['/abs.md', 'docs/../b.md', 'docs\\b.md', 'docs/x.mdx', 'src/a.md'];
    expect(validateAttachPaths(['docs/ok.md', ...bad], DEFAULT_ROOTS)).toEqual(bad);
  });

  it('rejects "." segments, NUL bytes and an empty path', () => {
    const bad = ['./docs/a.md', 'docs/./a.md', 'docs/a\0.md', ''];
    expect(validateAttachPaths(bad, DEFAULT_ROOTS)).toEqual(bad);
  });

  it('judges against the roots it is given', () => {
    expect(validateAttachPaths(['rfcs/a.md'], DEFAULT_ROOTS)).toEqual(['rfcs/a.md']);
    expect(validateAttachPaths(['rfcs/a.md'], ['rfcs/**/*.md'])).toEqual([]);
  });
});

describe('SetContextAttachmentsBody (AC-37 mass assignment, spec Untrusted inputs)', () => {
  it('accepts an ordered path list and rejects extra keys, duplicates, >200 paths, >512 chars', () => {
    expect(SetContextAttachmentsBody.safeParse({ paths: ['docs/a.md'] }).success).toBe(true);
    expect(SetContextAttachmentsBody.safeParse({ paths: [] }).success).toBe(true);
    expect(SetContextAttachmentsBody.safeParse({ paths: [], version: 2 }).success).toBe(false);
    expect(SetContextAttachmentsBody.safeParse({ paths: ['docs/a.md', 'docs/a.md'] }).success).toBe(false);
    const many = Array.from({ length: 201 }, (_, i) => `docs/f${i}.md`);
    expect(SetContextAttachmentsBody.safeParse({ paths: many }).success).toBe(false);
    expect(SetContextAttachmentsBody.safeParse({ paths: many.slice(0, 200) }).success).toBe(true);
    expect(SetContextAttachmentsBody.safeParse({ paths: [`docs/${'a'.repeat(510)}.md`] }).success).toBe(false);
  });
});

describe('sortDocuments (AC-65, AC-66)', () => {
  it('sorts specs → docs → insights, then path A to Z', () => {
    expect(DOC_TYPE_ORDER).toEqual(['specs', 'docs', 'insights']);
    const input = [
      { path: 'docs/z.md', type: 'docs' as const },
      { path: 'insights/a.md', type: 'insights' as const },
      { path: 'specs/b.md', type: 'specs' as const },
      { path: 'docs/a.md', type: 'docs' as const },
      { path: 'specs/a.md', type: 'specs' as const },
    ];
    const { documents, truncated } = sortDocuments(input);
    expect(documents.map((d) => d.path)).toEqual([
      'specs/a.md',
      'specs/b.md',
      'docs/a.md',
      'docs/z.md',
      'insights/a.md',
    ]);
    expect(truncated).toBe(false);
  });

  it('caps at 1,000 of 1,001 after sorting, and flags truncated', () => {
    expect(CONTEXT_LISTING_CAP).toBe(1000);
    const paths = Array.from({ length: 1001 }, (_, i) => `docs/f${String(i).padStart(4, '0')}.md`);
    // Reverse input: the one dropped must be the last in sort order, not the last in input.
    const input = [...paths].reverse().map((path) => ({ path, type: 'docs' as const }));
    const capped = sortDocuments(input);
    expect(capped.documents).toHaveLength(1000);
    expect(capped.documents[0]?.path).toBe('docs/f0000.md');
    expect(capped.documents[999]?.path).toBe('docs/f0999.md');
    expect(capped.truncated).toBe(true);

    const exact = sortDocuments(input.slice(1));
    expect(exact.documents).toHaveLength(1000);
    expect(exact.truncated).toBe(false);
  });
});

describe('dedupeFirst (AC-60)', () => {
  it('keeps the first position of a duplicate', () => {
    expect(dedupeFirst(['a.md', 'b.md', 'a.md', 'c.md', 'b.md'])).toEqual(['a.md', 'b.md', 'c.md']);
    expect(dedupeFirst([])).toEqual([]);
  });
});
