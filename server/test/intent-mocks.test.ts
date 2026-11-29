import { describe, it, expect } from 'vitest';
import { MockDocFetcher, MockGitHubClient } from '../src/adapters/mocks.js';
import { ExternalServiceError } from '../src/platform/errors.js';

/** Contract of the intent-layer mocks that later steps' tests rely on. */
describe('MockGitHubClient.getContent', () => {
  it('returns text keyed by `owner/name:path` and throws ExternalServiceError otherwise', async () => {
    const gh = new MockGitHubClient({ contents: { 'acme/api:specs/a.md': 'A' } });
    await expect(gh.getContent({ owner: 'acme', name: 'api' }, 'sha', 'specs/a.md')).resolves.toBe('A');
    await expect(gh.getContent({ owner: 'other', name: 'api' }, 'sha', 'specs/a.md')).rejects.toBeInstanceOf(
      ExternalServiceError,
    );
    await expect(gh.getContent({ owner: 'acme', name: 'api' }, 'sha', 'nope.md')).rejects.toBeInstanceOf(
      ExternalServiceError,
    );
  });
});

describe('MockDocFetcher', () => {
  it('returns canned results, network_error for unknown URLs, and records calls', async () => {
    const f = new MockDocFetcher({ 'https://x.test/a': { ok: true, text: 'hi', truncated: false } });
    await expect(f.fetchText('https://x.test/a')).resolves.toEqual({ ok: true, text: 'hi', truncated: false });
    await expect(f.fetchText('https://x.test/b')).resolves.toEqual({ ok: false, reason: 'network_error' });
    expect(f.fetched).toEqual(['https://x.test/a', 'https://x.test/b']);
  });
});
