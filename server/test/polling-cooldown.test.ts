import { describe, expect, it } from 'vitest';
import { cooldownMs, secondsUntilNextPoll } from '../src/modules/polling/cooldown.js';

describe('polling cooldown', () => {
  it('parses human durations', () => {
    expect(cooldownMs('2m')).toBe(120_000);
    expect(cooldownMs('30s')).toBe(30_000);
  });

  it('allows the first poll and blocks a second one inside the window', () => {
    const t0 = 1_000_000;
    expect(secondsUntilNextPoll('repo-a', '30s', t0)).toBe(0);
    expect(secondsUntilNextPoll('repo-a', '30s', t0 + 10_000)).toBe(20);
    expect(secondsUntilNextPoll('repo-a', '30s', t0 + 30_000)).toBe(0);
  });
});
