import { readdir, realpath, stat } from 'node:fs/promises';
import { join, sep } from 'node:path';
import type {
  ContextFileEntry,
  ContextFilesPort,
  ContextReadResult,
} from '../../modules/project-context/ports.js';
import { readContainedFileResult } from '../../platform/contained-read.js';

/**
 * Filesystem implementation of `ContextFilesPort`. A cloned repository is
 * untrusted: excluded folders are not walked, symlinked directories are never
 * entered, and a symlinked file is listed only when it resolves inside the root.
 */
export class FsContextFiles implements ContextFilesPort {
  async list(
    root: string,
    opts: { match: (relPath: string) => boolean; excludedDirs: readonly string[] },
  ): Promise<ContextFileEntry[] | null> {
    let realRoot: string;
    try {
      realRoot = await realpath(root);
    } catch {
      return null;
    }
    const excluded = new Set(opts.excludedDirs);
    const found: ContextFileEntry[] = [];
    const prefix = realRoot.endsWith(sep) ? realRoot : realRoot + sep;

    const walk = async (dirAbs: string, dirRel: string): Promise<void> => {
      let entries;
      try {
        entries = await readdir(dirAbs, { withFileTypes: true });
      } catch {
        return;
      }
      for (const entry of entries) {
        const rel = dirRel ? `${dirRel}/${entry.name}` : entry.name;
        const abs = join(dirAbs, entry.name);
        if (entry.isDirectory()) {
          if (!excluded.has(entry.name)) await walk(abs, rel);
        } else if (entry.isFile()) {
          if (!opts.match(rel)) continue;
          const size = await sizeOf(abs);
          if (size !== null) found.push({ path: rel, sizeBytes: size });
        } else if (entry.isSymbolicLink()) {
          if (!opts.match(rel)) continue;
          try {
            const real = await realpath(abs);
            if (!real.startsWith(prefix)) continue;
            const info = await stat(real);
            if (info.isFile()) found.push({ path: rel, sizeBytes: info.size });
          } catch {
            // broken link: not listed
          }
        }
      }
    };

    try {
      await walk(realRoot, '');
    } catch {
      return null;
    }
    return found;
  }

  async read(root: string, rel: string): Promise<ContextReadResult> {
    return readContainedFileResult(root, rel);
  }
}

async function sizeOf(abs: string): Promise<number | null> {
  try {
    return (await stat(abs)).size;
  } catch {
    return null;
  }
}
