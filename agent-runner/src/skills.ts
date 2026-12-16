import { readDevdigestFile } from './devdigest-files.js';
import { RunnerError } from './errors.js';

/**
 * Loads the checked-in `.devdigest/skills/<slug>.md` bodies referenced by the
 * manifest's `skills` slugs, in order. These are RESOLVED skill bodies (not
 * slugs) — `reviewPullRequest` (reviewer-core) takes strings, exactly like the
 * studio resolves slugs to DB rows before calling the same engine (AC-36
 * parity: both callers hand the engine already-resolved bodies).
 */
export function loadSkillBodies(devdigestDir: string, slugs: readonly string[]): string[] {
  return slugs.map((slug) => {
    // The manifest is repo content: `../x` must not read files outside `skills/`.
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(slug)) {
      throw new RunnerError(`Invalid skill slug in the agent manifest: ${JSON.stringify(slug)}`);
    }
    try {
      return readDevdigestFile(devdigestDir, `skills/${slug}.md`);
    } catch (err) {
      throw new RunnerError(`Cannot read the skill file for slug '${slug}': ${(err as Error).message}`);
    }
  });
}
