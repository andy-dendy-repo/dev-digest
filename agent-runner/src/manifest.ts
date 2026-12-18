import { readdirSync } from 'node:fs';
import path from 'node:path';
import { parse as parseYaml } from 'yaml';
import { AgentManifest } from '@devdigest/shared';
import { readDevdigestFile } from './devdigest-files.js';
import { RunnerError } from './errors.js';

/**
 * Loads and VALIDATES the checked-in `.devdigest/agents/<slug>.yaml` manifest
 * (AC-20). The manifest is written by the studio's export flow (not in this repo
 * yet) and is otherwise untrusted on-disk content by the time it reaches CI — it
 * is schema-validated with the same `AgentManifest` Zod contract before any of
 * its fields (system prompt, model, ci_fail_on) are used to build a review. Fail
 * clearly (a descriptive `RunnerError`) rather than silently defaulting or
 * partially trusting it.
 */

/** Unknown keys are errors: `ci_failon: any` would otherwise mean the default gate. */
const StrictAgentManifest = AgentManifest.strict();

/** Find the single agent manifest file under `<devdigestDir>/agents/`. */
export function findManifestPath(devdigestDir: string): string {
  const agentsDir = path.join(devdigestDir, 'agents');
  let entries: string[];
  try {
    entries = readdirSync(agentsDir);
  } catch (err) {
    throw new RunnerError(
      `Agent manifest directory not found: ${agentsDir} (${(err as Error).message})`,
    );
  }
  const yamlFiles = entries.filter((f) => f.endsWith('.yaml') || f.endsWith('.yml'));
  if (yamlFiles.length === 0) {
    throw new RunnerError(`No agent manifest (*.yaml) found in ${agentsDir}`);
  }
  if (yamlFiles.length > 1) {
    throw new RunnerError(
      `Expected exactly one agent manifest in ${agentsDir}, found ${yamlFiles.length}: ${yamlFiles.join(', ')}`,
    );
  }
  return path.join(agentsDir, yamlFiles[0]!);
}

/** Read, parse, and Zod-validate `<devdigestDir>/agents/<file>.yaml` (AC-20). */
export function loadAgentManifest(manifestPath: string): AgentManifest {
  const devdigestDir = path.dirname(path.dirname(manifestPath));
  let raw: string;
  try {
    raw = readDevdigestFile(devdigestDir, path.relative(devdigestDir, manifestPath));
  } catch (err) {
    throw new RunnerError(
      `Cannot read agent manifest at ${manifestPath}: ${(err as Error).message}`,
    );
  }

  let parsed: unknown;
  try {
    // 'error': the default also prints warnings, with manifest text, to the CI log.
    parsed = parseYaml(raw, { logLevel: 'error' });
  } catch (err) {
    throw new RunnerError(
      `Agent manifest at ${manifestPath} is not valid YAML: ${(err as Error).message}`,
    );
  }

  const result = StrictAgentManifest.safeParse(parsed);
  if (!result.success) {
    const issues = result.error.issues
      .map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`)
      .join('; ');
    throw new RunnerError(`Agent manifest at ${manifestPath} failed validation: ${issues}`);
  }
  return result.data;
}

/** Convenience: locate + load + validate in one call. */
export function loadManifest(devdigestDir: string): AgentManifest {
  return loadAgentManifest(findManifestPath(devdigestDir));
}
