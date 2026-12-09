import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { mkdtemp, mkdir, writeFile, symlink, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FsContextFiles } from '../src/adapters/context-files/index.js';
import { EXCLUDED_DIRS } from '../src/modules/repo-intel/constants.js';
import {
  MAX_CHECKOUT_FILE_BYTES,
  readContainedFile,
  readContainedFileResult,
} from '../src/platform/contained-read.js';

/**
 * SPEC-01 Project Context — T3: discovery and read of working-copy documents.
 * A cloned repo is untrusted: folders the index skips are not walked (AC-3),
 * escaping symlinks are neither listed (AC-3) nor read (AC-44), and a file over
 * 2 MB is refused with `over_limit` (AC-50).
 */
describe('contained read with reasons + FsContextFiles', () => {
  let base: string;
  let clone: string;
  const files = new FsContextFiles();
  const isMd = (rel: string) => rel.endsWith('.md');

  beforeAll(async () => {
    base = await mkdtemp(join(tmpdir(), 'dd-ctxfiles-'));
    clone = join(base, 'clone');
    const outside = join(base, 'outside');
    await mkdir(join(clone, 'docs'), { recursive: true });
    await mkdir(join(clone, 'other'), { recursive: true });
    await mkdir(join(clone, 'src'), { recursive: true });
    await mkdir(outside, { recursive: true });
    for (const d of ['node_modules/docs', '.git/docs', 'vendor/docs']) {
      await mkdir(join(clone, d), { recursive: true });
    }

    await writeFile(join(clone, 'docs', 'a.md'), '# A\n');
    await writeFile(join(clone, 'node_modules', 'docs', 'b.md'), 'b');
    await writeFile(join(clone, '.git', 'docs', 'c.md'), 'c');
    await writeFile(join(clone, 'vendor', 'docs', 'd.md'), 'd');
    await writeFile(join(clone, 'src', 'x.ts'), 'export {};\n');
    await writeFile(join(clone, 'other', 'n.md'), 'n');

    await writeFile(join(outside, 'secret.md'), 'TOP SECRET');
    await mkdir(join(outside, 'dir'), { recursive: true });
    await writeFile(join(outside, 'dir', 'hidden.md'), 'hidden');
    await symlink(join(outside, 'secret.md'), join(clone, 'docs', 'out.md'));
    await symlink('a.md', join(clone, 'docs', 'in.md'));
    await symlink(join(outside, 'dir'), join(clone, 'docs', 'outdir'));
    await symlink('../other', join(clone, 'docs', 'indir'));

    await writeFile(join(clone, 'docs', 'bin.md'), Buffer.from([0x61, 0x00, 0x62]));
    await writeFile(join(clone, 'docs', 'bad-utf8.md'), Buffer.from([0xff, 0xfe, 0xfd]));
    await writeFile(join(clone, 'docs', 'big.md'), Buffer.alloc(Math.floor(2.1 * 1024 * 1024), 0x61));
    await writeFile(join(clone, 'docs', 'exact.md'), Buffer.alloc(MAX_CHECKOUT_FILE_BYTES, 0x61));
    await writeFile(join(base, 'secret-sibling.md'), 'sibling');
  });

  afterAll(async () => {
    await rm(base, { recursive: true, force: true });
  });

  describe('list', () => {
    it('lists docs/a.md, skips node_modules/docs/b.md, .git/docs/c.md, vendor/docs/d.md (AC-1, AC-3)', async () => {
      const listed = await files.list(clone, { match: isMd, excludedDirs: EXCLUDED_DIRS });
      const paths = (listed ?? []).map((f) => f.path);
      expect(paths).toContain('docs/a.md');
      expect(paths).toContain('other/n.md');
      expect(paths).not.toContain('node_modules/docs/b.md');
      expect(paths).not.toContain('.git/docs/c.md');
      expect(paths).not.toContain('vendor/docs/d.md');
      expect(paths).not.toContain('src/x.ts');
      const a = (listed ?? []).find((f) => f.path === 'docs/a.md');
      expect(a?.sizeBytes).toBe(Buffer.byteLength('# A\n'));
    });

    it('a symlinked file to outside is not listed; one inside is (AC-3)', async () => {
      const paths = ((await files.list(clone, { match: isMd, excludedDirs: EXCLUDED_DIRS })) ?? []).map(
        (f) => f.path,
      );
      expect(paths).not.toContain('docs/out.md');
      expect(paths).toContain('docs/in.md');
    });

    it('does not descend into symlinked directories, inside or outside the root', async () => {
      const paths = ((await files.list(clone, { match: isMd, excludedDirs: EXCLUDED_DIRS })) ?? []).map(
        (f) => f.path,
      );
      expect(paths).not.toContain('docs/outdir/hidden.md');
      expect(paths).not.toContain('docs/indir/n.md');
    });

    it('returns null for a missing root', async () => {
      expect(await files.list(join(base, 'does-not-exist'), { match: isMd, excludedDirs: EXCLUDED_DIRS })).toBeNull();
    });
  });

  describe('readContainedFileResult / read reasons (AC-44, AC-50)', () => {
    it('reads text inside the clone, following an inside symlink', async () => {
      expect(await readContainedFileResult(clone, 'docs/a.md')).toEqual({ ok: true, text: '# A\n' });
      expect(await readContainedFileResult(clone, 'docs/in.md')).toEqual({ ok: true, text: '# A\n' });
    });

    it('reports missing, not_file, outside_repo, unreadable and over_limit', async () => {
      expect(await readContainedFileResult(clone, 'docs/nope.md')).toEqual({ ok: false, reason: 'missing' });
      expect(await readContainedFileResult(clone, 'docs')).toEqual({ ok: false, reason: 'not_file' });
      expect(await readContainedFileResult(clone, 'docs/out.md')).toEqual({ ok: false, reason: 'outside_repo' });
      expect(await readContainedFileResult(clone, '../secret-sibling.md')).toEqual({
        ok: false,
        reason: 'outside_repo',
      });
      expect(await readContainedFileResult(clone, 'docs/bin.md')).toEqual({ ok: false, reason: 'unreadable' });
      expect(await readContainedFileResult(clone, 'docs/bad-utf8.md')).toEqual({
        ok: false,
        reason: 'unreadable',
      });
      expect(await readContainedFileResult(clone, 'docs/big.md')).toEqual({ ok: false, reason: 'over_limit' });
    });

    it('a file of exactly 2 MB is still read; the wrapper keeps returning null on every refusal', async () => {
      const exact = await readContainedFileResult(clone, 'docs/exact.md');
      expect(exact.ok).toBe(true);
      expect(await readContainedFile(clone, 'docs/big.md')).toBeNull();
      expect(await readContainedFile(clone, 'docs/out.md')).toBeNull();
      expect(await readContainedFile(clone, 'docs/a.md')).toBe('# A\n');
    });

    it('FsContextFiles.read returns the same results through the port', async () => {
      expect(await files.read(clone, 'docs/a.md')).toEqual({ ok: true, text: '# A\n' });
      expect(await files.read(clone, 'docs/out.md')).toEqual({ ok: false, reason: 'outside_repo' });
      expect(await files.read(clone, 'docs/big.md')).toEqual({ ok: false, reason: 'over_limit' });
      expect(await files.read(clone, 'docs/gone.md')).toEqual({ ok: false, reason: 'missing' });
    });
  });
});
