import path from 'node:path';
import type { CiEnv } from './context.js';
import { RunnerError } from './errors.js';

const POST_AS = ['github_review', 'pr_comment', 'none'] as const;
/** How the result is posted to the PR. */
export type PostAs = (typeof POST_AS)[number];

export interface RunnerConfig {
  devdigestDir: string;
  postAs: PostAs;
  apiKey: string;
}

/** Where `devdigest-result.json` goes. Separate from `resolveConfig`: needed even when config is invalid. */
export function resolveResultPath(env: CiEnv): string {
  return env.DEVDIGEST_RESULT_PATH || path.join(process.cwd(), 'devdigest-result.json');
}

function resolvePostAs(value: string | undefined): PostAs {
  if (!value) return 'github_review';
  const match = POST_AS.find((p) => p === value);
  if (!match) {
    throw new RunnerError(
      `Invalid configuration: DEVDIGEST_POST_AS must be one of ${POST_AS.join(', ')} (got: ${JSON.stringify(value)})`,
    );
  }
  return match;
}

/** Check the environment before any network call, and report every missing variable at once. */
export function resolveConfig(env: CiEnv): RunnerConfig {
  const postAs = resolvePostAs(env.DEVDIGEST_POST_AS);
  const apiKey = env.OPENROUTER_API_KEY?.trim() ?? '';

  const missing: string[] = [];
  if (!apiKey) missing.push('OPENROUTER_API_KEY');
  if (postAs !== 'none' && !env.GITHUB_TOKEN?.trim()) missing.push('GITHUB_TOKEN');
  if (!env.GITHUB_REPOSITORY) missing.push('GITHUB_REPOSITORY');
  if (!env.PR_NUMBER && !env.GITHUB_EVENT_PATH) missing.push('PR_NUMBER (or GITHUB_EVENT_PATH)');
  if (missing.length > 0) {
    throw new RunnerError(`Invalid configuration: missing environment variable(s): ${missing.join(', ')}`);
  }

  return { devdigestDir: env.DEVDIGEST_DIR || path.join(process.cwd(), '.devdigest'), postAs, apiKey };
}
