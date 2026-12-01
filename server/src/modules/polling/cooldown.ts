import parse from 'parse-duration';

/**
 * Manual-poll cooldown: a repo can be polled at most once per window.
 * The window is a duration string from config (POLL_COOLDOWN, e.g. "30s", "2m").
 */
const lastPollAt = new Map<string, number>();

export function cooldownMs(window: string): number {
  return parse(window) as number;
}

/** Returns seconds left before the repo may be polled again (0 = allowed now). */
export function secondsUntilNextPoll(repoId: string, window: string, now = Date.now()): number {
  const last = lastPollAt.get(repoId) ?? 0;
  const wait = last + cooldownMs(window) - now;
  if (wait > 0) return Math.ceil(wait / 1000);
  lastPollAt.set(repoId, now);
  return 0;
}
