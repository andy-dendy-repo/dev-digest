import { readFileSync } from 'node:fs';
import { z } from 'zod';
import { RunnerError } from './errors.js';

/**
 * Resolves the PR context (owner/repo/number/title/body) from the
 * GitHub-Actions-injected env vars + the standard `pull_request` event
 * payload — "the CI context" the runner assembles the diff + PR body/title
 * from (T8 action). `GITHUB_REPOSITORY` and `PR_NUMBER` are explicit env vars
 * the generated workflow sets (Export to CI, not in this repo yet);
 * `GITHUB_EVENT_PATH` is a default GitHub Actions runtime var (always present)
 * pointing at the JSON payload for the triggering event, which carries the
 * (untrusted, author-controlled) PR title/body.
 */

export interface CiEnv {
  GITHUB_REPOSITORY?: string;
  PR_NUMBER?: string;
  GITHUB_EVENT_PATH?: string;
  [key: string]: string | undefined;
}

export interface PrContext {
  owner: string;
  repo: string;
  prNumber: number;
  /** PR title (untrusted, author-controlled). */
  title: string;
  /** PR body/description (untrusted, author-controlled). */
  body: string;
  /** PR head commit SHA from the event payload, when present. */
  headSha?: string;
}

/** The part of the event payload we use. Non-PR events have no `pull_request`. */
const EventPayload = z.object({
  pull_request: z
    .object({
      number: z.number().int(),
      title: z.string().nullish(),
      body: z.string().nullish(),
      head: z.object({ sha: z.string().nullish() }).nullish(),
    })
    .nullish(),
});

function readEventPayload(eventPath: string | undefined): z.infer<typeof EventPayload> | null {
  if (!eventPath) return null;
  let json: unknown;
  try {
    json = JSON.parse(readFileSync(eventPath, 'utf8'));
  } catch (err) {
    throw new RunnerError(`Cannot read the event payload at ${eventPath}: ${(err as Error).message}`);
  }
  const result = EventPayload.safeParse(json);
  if (!result.success) {
    const issues = result.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new RunnerError(`Unexpected event payload at ${eventPath}: ${issues}`);
  }
  return result.data;
}

/** Resolve the PR context from env + the event payload, when there is one. */
export function resolvePrContext(env: CiEnv): PrContext {
  const repository = env.GITHUB_REPOSITORY;
  const match = /^([^/\s]+)\/([^/\s]+)$/.exec(repository ?? '');
  if (!match) {
    throw new RunnerError(
      `GITHUB_REPOSITORY must be set to "owner/name" (got: ${JSON.stringify(repository)})`,
    );
  }

  const pr = readEventPayload(env.GITHUB_EVENT_PATH)?.pull_request;
  const prNumber = env.PR_NUMBER ? Number(env.PR_NUMBER) : (pr?.number ?? NaN);
  if (!Number.isInteger(prNumber) || prNumber <= 0) {
    throw new RunnerError(
      `PR_NUMBER must resolve to a positive integer (env PR_NUMBER=${JSON.stringify(env.PR_NUMBER)}, event pull_request.number=${JSON.stringify(pr?.number)})`,
    );
  }
  if (pr && pr.number !== prNumber) {
    throw new RunnerError(`PR_NUMBER is ${prNumber}, but the event payload is for PR #${pr.number}`);
  }

  const headSha = pr?.head?.sha;
  return {
    owner: match[1]!,
    repo: match[2]!,
    prNumber,
    title: pr?.title ?? '',
    body: pr?.body ?? '',
    ...(headSha ? { headSha } : {}),
  };
}
