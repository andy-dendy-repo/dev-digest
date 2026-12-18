import { readFile } from 'node:fs/promises';
import type { RunnerBundleSource } from '../../modules/ci/ports.js';

/** `RunnerBundleSource` over the built `agent-runner/dist/index.js`; `null` when the file is missing. */
export class FsRunnerBundleSource implements RunnerBundleSource {
  constructor(private path: string) {}

  async read(): Promise<string | null> {
    try {
      return await readFile(this.path, 'utf8');
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw err;
    }
  }
}
