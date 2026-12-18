import { describe, it, expect } from 'vitest';
import { hunkForLine } from '../src/modules/reviews/diff-hunk.js';

/**
 * SPEC-03 T8 (AC-34, AC-35, AC-36): cut the hunk that contains a finding's start
 * line out of a raw unified diff. Pure function over `diff.raw`.
 */

const RAW = `diff --git a/src/a.ts b/src/a.ts
index 111..222 100644
--- a/src/a.ts
+++ b/src/a.ts
@@ -1,3 +1,4 @@
 const a = 1;
+const aNew = 2;
 const b = 2;
 const c = 3;
@@ -40,3 +41,4 @@
 function far() {
+  return 'far-added';
 }
 // end
diff --git a/src/b.ts b/src/b.ts
index 333..444 100644
--- a/src/b.ts
+++ b/src/b.ts
@@ -5,2 +5,3 @@
 keep();
+bOnlyLine();
 done();
`;

describe('hunkForLine', () => {
  it('returns only the hunk whose new-side range contains the line', () => {
    const first = hunkForLine(RAW, 'src/a.ts', 2);
    expect(first).not.toBeNull();
    expect(first!.whole).toBe(false);
    expect(first!.text).toContain('@@ -1,3 +1,4 @@');
    expect(first!.text).toContain('+const aNew = 2;');
    expect(first!.text).not.toContain('far-added');
    expect(first!.text).not.toContain('bOnlyLine');

    const second = hunkForLine(RAW, 'src/a.ts', 42);
    expect(second!.whole).toBe(false);
    expect(second!.text).toContain('far-added');
    expect(second!.text).not.toContain('aNew');
  });

  it('works for a later file of a multi-file diff and keeps files apart', () => {
    const b = hunkForLine(RAW, 'src/b.ts', 6);
    expect(b!.whole).toBe(false);
    expect(b!.text).toContain('+bOnlyLine();');
    expect(b!.text).not.toContain('src/a.ts');
    expect(b!.text).not.toContain('aNew');
  });

  it('falls back to the whole file block when no hunk contains the line', () => {
    const whole = hunkForLine(RAW, 'src/a.ts', 500);
    expect(whole).not.toBeNull();
    expect(whole!.whole).toBe(true);
    expect(whole!.text).toContain('aNew');
    expect(whole!.text).toContain('far-added');
    expect(whole!.text).not.toContain('bOnlyLine');
  });

  it('returns null when the diff has no block for the file', () => {
    expect(hunkForLine(RAW, 'src/missing.ts', 1)).toBeNull();
    expect(hunkForLine('', 'src/a.ts', 1)).toBeNull();
  });
});
