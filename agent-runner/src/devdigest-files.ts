import { readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { RunnerError } from './errors.js';

/**
 * Read a file that must really be inside the `.devdigest/` dir. Git can store
 * symlinks, so a checked-in `skills/x.md` may point at any file on the CI
 * machine, and its content would go to the model.
 */
export function readDevdigestFile(devdigestDir: string, relativePath: string): string {
  const file = realpathSync(path.join(devdigestDir, relativePath));
  if (!file.startsWith(realpathSync(devdigestDir) + path.sep)) {
    throw new RunnerError(`${relativePath} is a link to a file outside ${devdigestDir}`);
  }
  return readFileSync(file, 'utf8');
}
