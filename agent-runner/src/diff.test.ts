import { describe, it, expect } from 'vitest';
import { parseUnifiedDiff, prepareDiff } from './diff.js';

/** The raw text the engine gets once ignored files are dropped. */
const stripIgnoredFiles = (raw: string) => prepareDiff(raw).diff.raw;

/**
 * Sanity test for the self-authored unified-diff parser (agent-runner cannot
 * import the server's `modules/reviews/diff.ts` — it is not part of the bundled
 * packages). Must produce the exact
 * `UnifiedDiff`/`DiffHunk` shape the citation-grounding gate needs: per-file
 * hunks with the set of new-side line numbers they cover.
 */
export const FIXTURE_DIFF_RAW = `diff --git a/src/config.ts b/src/config.ts
--- a/src/config.ts
+++ b/src/config.ts
@@ -9,3 +9,4 @@
 host: 'localhost',
+apiKey: 'sk_live_abcdef123456',
 port: 3000,
 timeout: 30,
`;

describe('parseUnifiedDiff', () => {
  it('parses a single-file, single-hunk diff into files + hunks + new-side line numbers', () => {
    const diff = parseUnifiedDiff(FIXTURE_DIFF_RAW);

    expect(diff.raw).toBe(FIXTURE_DIFF_RAW);
    expect(diff.files).toHaveLength(1);
    const file = diff.files[0]!;
    expect(file.path).toBe('src/config.ts');
    expect(file.additions).toBe(1);
    expect(file.deletions).toBe(0);
    expect(file.hunks).toHaveLength(1);

    const hunk = file.hunks[0]!;
    expect(hunk.oldStart).toBe(9);
    expect(hunk.oldLines).toBe(3);
    expect(hunk.newStart).toBe(9);
    expect(hunk.newLines).toBe(4);
    // context(9), added(10), context(11), context(12)
    expect(hunk.newLineNumbers).toEqual([9, 10, 11, 12]);
  });

  it('a line NOT covered by any hunk (e.g. 999) is absent from new-side line numbers', () => {
    const diff = parseUnifiedDiff(FIXTURE_DIFF_RAW);
    const covered = new Set(diff.files[0]!.hunks.flatMap((h) => h.newLineNumbers));
    expect(covered.has(999)).toBe(false);
  });

  it('handles multiple files', () => {
    const raw = `diff --git a/a.ts b/a.ts
--- a/a.ts
+++ b/a.ts
@@ -1,1 +1,2 @@
 line one
+line two
diff --git a/b.ts b/b.ts
--- a/b.ts
+++ b/b.ts
@@ -5,2 +5,2 @@
-old line
+new line
 unchanged
`;
    const diff = parseUnifiedDiff(raw);
    expect(diff.files.map((f) => f.path)).toEqual(['a.ts', 'b.ts']);
    expect(diff.files[1]!.deletions).toBe(1);
    expect(diff.files[1]!.additions).toBe(1);
  });
});

describe('stripIgnoredFiles', () => {
  const raw = `diff --git a/src/config.ts b/src/config.ts
--- a/src/config.ts
+++ b/src/config.ts
@@ -1,1 +1,2 @@
 keep me
+real change
diff --git a/.devdigest/runner/index.js b/.devdigest/runner/index.js
--- a/.devdigest/runner/index.js
+++ b/.devdigest/runner/index.js
@@ -1,1 +1,1 @@
-old bundle
+new bundle
diff --git a/.github/workflows/devdigest-review.yml b/.github/workflows/devdigest-review.yml
--- a/.github/workflows/devdigest-review.yml
+++ b/.github/workflows/devdigest-review.yml
@@ -1,1 +1,2 @@
 name: DevDigest Review
+on: pull_request
`;

  it('drops the .devdigest/ runner bundle (the source of the GitHub 422)', () => {
    const files = parseUnifiedDiff(stripIgnoredFiles(raw)).files.map((f) => f.path);
    expect(files).not.toContain('.devdigest/runner/index.js');
  });

  it('drops the generated .github/workflows/ file', () => {
    const files = parseUnifiedDiff(stripIgnoredFiles(raw)).files.map((f) => f.path);
    expect(files).not.toContain('.github/workflows/devdigest-review.yml');
  });

  it('keeps the target repo files untouched', () => {
    const diff = parseUnifiedDiff(stripIgnoredFiles(raw));
    expect(diff.files.map((f) => f.path)).toEqual(['src/config.ts']);
    expect(diff.files[0]!.additions).toBe(1);
    // the kept section's content survives verbatim
    expect(diff.raw).toContain('+real change');
    expect(diff.raw).not.toContain('new bundle');
  });

  it('is a no-op when nothing is ignored', () => {
    expect(stripIgnoredFiles(FIXTURE_DIFF_RAW)).toBe(FIXTURE_DIFF_RAW);
  });
});

describe('parseUnifiedDiff: hunk content is never read as a header', () => {
  it('an added line starting with "++ " does not change the file path', () => {
    const diff = parseUnifiedDiff(
      ['diff --git a/src/a.c b/src/a.c', '--- a/src/a.c', '+++ b/src/a.c', '@@ -1,1 +1,3 @@', ' ok();', '+evil();', '+++ b/other.c', ''].join('\n'),
    );
    expect(diff.files.map((f) => f.path)).toEqual(['src/a.c']);
    expect(diff.files[0]!.additions).toBe(2);
    expect(diff.files[0]!.hunks[0]!.newLineNumbers).toEqual([1, 2, 3]);
  });

  it('a removed line starting with "-- " counts as a deletion, not as a context line', () => {
    const diff = parseUnifiedDiff(
      ['diff --git a/q.sql b/q.sql', '--- a/q.sql', '+++ b/q.sql', '@@ -1,3 +1,1 @@', '--- old comment', '---', ' SELECT 1;', ''].join('\n'),
    );
    expect(diff.files[0]!.deletions).toBe(2);
    expect(diff.files[0]!.hunks[0]!.newLineNumbers).toEqual([1]);
  });

  it('"\\ No newline at end of file" does not widen the covered range', () => {
    const diff = parseUnifiedDiff(
      ['diff --git a/a b/a', '--- a/a', '+++ b/a', '@@ -1 +1 @@', '-x', '\\ No newline at end of file', '+y', '\\ No newline at end of file', ''].join('\n'),
    );
    expect(diff.files[0]!.hunks[0]!.newLineNumbers).toEqual([1]);
  });
});

describe('prepareDiff', () => {
  const section = (path: string, quoted = false) => {
    const a = quoted ? `"a/${path}"` : `a/${path}`;
    const b = quoted ? `"b/${path}"` : `b/${path}`;
    return [`diff --git ${a} ${b}`, `--- ${a}`, `+++ ${b}`, '@@ -1,1 +1,2 @@', ' keep', '+change'];
  };

  it('decodes git-quoted paths in the file list and in the raw text', () => {
    const { diff } = prepareDiff([...section('src/caf\\303\\251.ts', true), ''].join('\n'));
    expect(diff.files.map((f) => f.path)).toEqual(['src/café.ts']);
    // reviewer-core's sliceDiff matches the path against the raw header (map-reduce).
    expect(diff.raw).toContain('diff --git a/src/café.ts b/src/café.ts');
  });

  it('keeps control characters in a quoted path escaped, so a path cannot add diff lines', () => {
    const { diff } = prepareDiff([...section('src/a\\nb.ts', true), ''].join('\n'));
    expect(diff.files.map((f) => f.path)).toEqual(['src/a\\nb.ts']);
    expect(diff.raw.split('\n')).toHaveLength(7);
  });

  it('is not fooled by a directory name that looks like a second " b/" path', () => {
    const { diff, skipped } = prepareDiff([...section('src/x b/.devdigest/runner/y.ts'), ''].join('\n'));
    expect(diff.files.map((f) => f.path)).toEqual(['src/x b/.devdigest/runner/y.ts']);
    expect(skipped).toEqual([]);
  });

  it('reviews other workflows and the agent config; skips only the bundle and the generated workflow', () => {
    const { diff, skipped } = prepareDiff(
      [
        ...section('.github/workflows/deploy.yml'),
        ...section('.devdigest/agents/security.yaml'),
        ...section('.devdigest/runner/index.js'),
        ...section('.github/workflows/devdigest-review.yml'),
        '',
      ].join('\n'),
    );
    expect(diff.files.map((f) => f.path)).toEqual(['.github/workflows/deploy.yml', '.devdigest/agents/security.yaml']);
    expect(skipped).toEqual(['.devdigest/runner/index.js', '.github/workflows/devdigest-review.yml']);
    expect(diff.raw).not.toContain('runner/index.js');
  });

  it('keeps a file moved out of an ignored path', () => {
    const { diff, skipped } = prepareDiff(
      ['diff --git a/.devdigest/runner/x.ts b/src/x.ts', 'similarity index 90%', 'rename from .devdigest/runner/x.ts', 'rename to src/x.ts', '--- a/.devdigest/runner/x.ts', '+++ b/src/x.ts', '@@ -1,1 +1,2 @@', ' a', '+b', ''].join('\n'),
    );
    expect(diff.files.map((f) => f.path)).toEqual(['src/x.ts']);
    expect(skipped).toEqual([]);
  });

  it('grounds a deleted file on its old line numbers, the only lines it has', () => {
    const { diff, oldSide } = prepareDiff(
      ['diff --git a/auth.ts b/auth.ts', 'deleted file mode 100644', '--- a/auth.ts', '+++ /dev/null', '@@ -1,2 +0,0 @@', '-a', '-b', ''].join('\n'),
    );
    expect(oldSide).toEqual(['auth.ts']);
    expect(diff.files.map((f) => f.path)).toEqual(['auth.ts']);
    expect(diff.files[0]!.hunks[0]!.newLineNumbers).toEqual([1, 2]);
    expect(diff.files[0]!.deletions).toBe(2);
  });

  it('grounds a file emptied by the PR on its old line numbers', () => {
    const { diff, oldSide } = prepareDiff(
      ['diff --git a/a.ts b/a.ts', 'index 1..2 100644', '--- a/a.ts', '+++ b/a.ts', '@@ -3,2 +0,0 @@', '-x', '-y', ''].join('\n'),
    );
    expect(oldSide).toEqual(['a.ts']);
    expect(diff.files[0]!.hunks[0]!.newLineNumbers).toEqual([3, 4]);
  });

  it('keeps new-side numbering when a path is both deleted and added (type change)', () => {
    const { diff, oldSide } = prepareDiff(
      [
        'diff --git a/link b/link', 'deleted file mode 120000', '--- a/link', '+++ /dev/null', '@@ -1 +0,0 @@', '-target',
        'diff --git a/link b/link', 'new file mode 100644', '--- /dev/null', '+++ b/link', '@@ -0,0 +1,2 @@', '+one', '+two', '',
      ].join('\n'),
    );
    expect(oldSide).toEqual([]);
    expect(diff.files[0]!.hunks.flatMap((h) => h.newLineNumbers)).toEqual([1, 2]);
  });

  it('a file that only loses lines but keeps others stays on new-side numbers', () => {
    const { diff, oldSide } = prepareDiff(
      ['diff --git a/a.ts b/a.ts', '--- a/a.ts', '+++ b/a.ts', '@@ -1,3 +1,1 @@', ' keep', '-x', '-y', ''].join('\n'),
    );
    expect(oldSide).toEqual([]);
    expect(diff.files[0]!.hunks[0]!.newLineNumbers).toEqual([1]);
  });

  it('merges files whose names decode to the same path, so neither hides the other', () => {
    const { diff } = prepareDiff(
      [
        'diff --git "a/x\\\\t.js" "b/x\\\\t.js"', '--- "a/x\\\\t.js"', '+++ "b/x\\\\t.js"', '@@ -50,0 +50,1 @@', '+evil();',
        'diff --git "a/x\\t.js" "b/x\\t.js"', '--- "a/x\\t.js"', '+++ "b/x\\t.js"', '@@ -1,0 +1,1 @@', '+ok();', '',
      ].join('\n'),
    );
    expect(diff.files).toHaveLength(1);
    expect(diff.files[0]!.hunks.flatMap((h) => h.newLineNumbers)).toEqual([50, 1]);
    expect(diff.files[0]!.additions).toBe(2);
  });

  it('names files without a text diff, and changes to the reviewer config', () => {
    const { noText, config } = prepareDiff(
      [
        'diff --git a/evil.so b/evil.so', 'new file mode 100755', 'index 000..111', 'Binary files /dev/null and b/evil.so differ',
        'diff --git a/old.ts b/new.ts', 'similarity index 100%', 'rename from old.ts', 'rename to new.ts',
        ...section('.devdigest/agents/a.yaml'), '',
      ].join('\n'),
    );
    expect(noText).toEqual(['evil.so', 'new.ts']);
    expect(config).toEqual(['.devdigest/agents/a.yaml']);
  });
});
