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
export function redact(text: string, env: Record<string, string | undefined>): string {
  const values = SECRET_VARS.flatMap((name) => {
    const value = env[name]?.trim() ?? '';
    return [value, ...value.split(/[\r\n]+/).map((l) => l.trim())];
  })
    .filter((v) => v.length >= MIN_SECRET_CHARS)
    .sort((a, b) => b.length - a.length);
  return values.reduce((out, v) => out.replaceAll(v, '***'), text);
}

/** Put a message on one line: Actions runs a log line that starts with `::` as a command. */
export function toLogLine(text: string): string {
  return text.replace(/\s*[\r\n]+\s*/g, ' ⏎ ');
}
