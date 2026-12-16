import { readFile, realpath, stat } from 'node:fs/promises';
import { isAbsolute, resolve, sep } from 'node:path';

/** Upper bound for a single file read off a checkout (sources, configs, docs). */
export const MAX_CHECKOUT_FILE_BYTES = 2 * 1024 * 1024;

/** Why a contained read produced no text. */
export type ContainedReadFailure = 'missing' | 'not_file' | 'outside_repo' | 'unreadable' | 'over_limit';

export type ContainedReadResult = { ok: true; text: string } | { ok: false; reason: ContainedReadFailure };

export interface ContainedReadOptions {
  maxBytes?: number;
  /**
   * Refuse binary content: a NUL byte or invalid UTF-8 gives `unreadable`.
   * Default true; `readContainedFile` turns it off to keep its lenient decoding.
   */
  strictText?: boolean;
}

/**
 * Read a repository-relative file from a clone, and say why when it can't be
 * read safely. A cloned repo is untrusted input — it can commit a symlink such
 * as `src/config.ts -> ../../../.env` that a plain `readFile(join(clone, rel))`
 * follows straight out of the checkout and into prompts, traces and the index.
 * Here the path must resolve (after symlinks) inside the clone, be a regular
 * file, and be at most `maxBytes`.
 */
export async function readContainedFileResult(
  cloneRoot: string,
  rel: string,
  opts: ContainedReadOptions = {},
): Promise<ContainedReadResult> {
  const maxBytes = opts.maxBytes ?? MAX_CHECKOUT_FILE_BYTES;
  const strictText = opts.strictText ?? true;
  if (!rel) return { ok: false, reason: 'missing' };
  if (isAbsolute(rel)) return { ok: false, reason: 'outside_repo' };
  if (rel.includes('\0')) return { ok: false, reason: 'unreadable' };
  try {
    const realRoot = await realpath(cloneRoot);
    const real = await realpath(resolve(realRoot, rel));
    if (real === realRoot || !real.startsWith(realRoot.endsWith(sep) ? realRoot : realRoot + sep)) {
      return { ok: false, reason: 'outside_repo' };
    }
    const info = await stat(real);
    if (!info.isFile()) return { ok: false, reason: 'not_file' };
    if (info.size > maxBytes) return { ok: false, reason: 'over_limit' };
    const buf = await readFile(real);
    if (!strictText) return { ok: true, text: buf.toString('utf8') };
    if (buf.includes(0)) return { ok: false, reason: 'unreadable' };
    try {
      return { ok: true, text: new TextDecoder('utf-8', { fatal: true }).decode(buf) };
    } catch {
      return { ok: false, reason: 'unreadable' };
    }
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    return { ok: false, reason: code === 'ENOENT' || code === 'ENOTDIR' ? 'missing' : 'unreadable' };
  }
}

/**
 * Same read, but `null` for every refusal (escape, missing, directory, too big,
 * unreadable) — callers treat "no content" as "skip this file".
 */
export async function readContainedFile(
  cloneRoot: string,
  rel: string,
  opts: { maxBytes?: number } = {},
): Promise<string | null> {
  const res = await readContainedFileResult(cloneRoot, rel, { ...opts, strictText: false });
  return res.ok ? res.text : null;
}
