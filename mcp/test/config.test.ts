import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';

describe('loadConfig', () => {
  it('defaults to the local API with sane budgets', () => {
    expect(loadConfig({})).toEqual({
      apiUrl: 'http://127.0.0.1:3001',
      requestTimeoutMs: 15_000,
      stallMs: 20_000,
      maxChars: 40_000,
    });
  });

  it('accepts localhost and ::1', () => {
    expect(loadConfig({ DEVDIGEST_API_URL: 'http://localhost:3001' }).apiUrl).toBe('http://localhost:3001');
    expect(loadConfig({ DEVDIGEST_API_URL: 'http://[::1]:3001' }).apiUrl).toBe('http://[::1]:3001');
  });

  it('trims a trailing slash, so paths do not become //agents', () => {
    expect(loadConfig({ DEVDIGEST_API_URL: 'http://127.0.0.1:3001/' }).apiUrl).toBe('http://127.0.0.1:3001');
  });

  it('refuses a non-loopback host: the API has no authentication to protect it', () => {
    expect(() => loadConfig({ DEVDIGEST_API_URL: 'http://evil.example.com' })).toThrow(
      /must point at this machine/,
    );
    expect(() => loadConfig({ DEVDIGEST_API_URL: 'http://169.254.169.254' })).toThrow(
      /must point at this machine/,
    );
  });

  it('rejects a value that is not a URL at all', () => {
    expect(() => loadConfig({ DEVDIGEST_API_URL: 'not a url' })).toThrow(/is not a URL/);
  });

  it('rejects budgets outside their range instead of silently clamping', () => {
    expect(() => loadConfig({ DEVDIGEST_MCP_REQUEST_TIMEOUT_MS: '10' })).toThrow(/Bad DevDigest MCP configuration/);
    expect(() => loadConfig({ DEVDIGEST_MCP_MAX_CHARS: '10000000' })).toThrow(/Bad DevDigest MCP configuration/);
  });

  it('reports every bad variable at once — each one withheld costs a restart', () => {
    try {
      loadConfig({ DEVDIGEST_MCP_REQUEST_TIMEOUT_MS: '10', DEVDIGEST_MCP_MAX_CHARS: '10' });
      expect.unreachable('expected a configuration error');
    } catch (err) {
      const message = (err as Error).message;
      expect(message).toContain('DEVDIGEST_MCP_REQUEST_TIMEOUT_MS');
      expect(message).toContain('DEVDIGEST_MCP_MAX_CHARS');
    }
  });

  it('coerces numeric env strings', () => {
    expect(loadConfig({ DEVDIGEST_MCP_MAX_CHARS: '12000' }).maxChars).toBe(12_000);
  });
});
