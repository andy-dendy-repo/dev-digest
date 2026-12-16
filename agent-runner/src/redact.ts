import type { GitHubReviewPayload } from '@devdigest/shared';

type Env = Record<string, string | undefined>;

/** Env vars whose values must never reach a log, the result file or a posted comment. */
const SECRET_VARS = ['OPENROUTER_API_KEY', 'GITHUB_TOKEN'] as const;
/** Don't replace fragments this short: they would match ordinary text. */
const MIN_SECRET_CHARS = 4;

/**
 * Remove secret values from text that may echo them: API error bodies, or
 * `fetch`, which puts the whole header value in its "invalid header" error. Each
 * line of a value is matched too, because GitHub's own log masking can miss a
 * secret that contains a line break.
 */
export function redact(text: string, env: Env): string {
  const values = SECRET_VARS.flatMap((name) => {
    const value = env[name]?.trim() ?? '';
    return [value, ...value.split(/[\r\n]+/).map((l) => l.trim())];
  })
    .filter((v) => v.length >= MIN_SECRET_CHARS)
    .sort((a, b) => b.length - a.length);
  return values.reduce((out, v) => out.replaceAll(v, '***'), text);
}

/** Secrets never enter the prompt, so this is a second line of defence for what we post. */
export function redactPayload(payload: GitHubReviewPayload, env: Env): GitHubReviewPayload {
  return {
    ...payload,
    body: redact(payload.body, env),
    ...(payload.comments
      ? { comments: payload.comments.map((c) => ({ ...c, body: redact(c.body, env) })) }
      : {}),
  };
}

/**
 * Make text safe for the Actions log, which runs commands it finds there:
 * `::cmd::` at the start of a line and `##[cmd]` anywhere in one.
 */
export function toLogLine(text: string): string {
  return text.replace(/\s*[\r\n]+\s*/g, ' ⏎ ').replaceAll('##[', '## [');
}
