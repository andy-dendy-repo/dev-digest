import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createServer, type IncomingHttpHeaders, type IncomingMessage, type ServerResponse, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { LookupAddress, LookupOptions } from 'node:dns';
import type { DocFetchResult } from '@devdigest/shared';
import { NodeDocFetcher } from '../src/adapters/doc-fetcher/index.js';
import { isBlockedAddress } from '../src/adapters/doc-fetcher/ip-policy.js';

/**
 * M3 Step 5 — SSRF-safe DocFetcher. Contract assumed by these tests:
 *   new NodeDocFetcher({ lookup?, isBlockedAddress?, allowedPorts?, timeoutMs? })
 *   fetchText(url): Promise<DocFetchResult>
 *   DocFetchResult = { ok: true, text, truncated } | { ok: false, reason: DocFetchFailure }
 * `lookup` is a dns.lookup-compatible resolver (callback style, honours options.all);
 * the fetcher must validate EVERY address it returns.
 */

const LONG_TEXT = 'This is a readable specification paragraph about rate limiting. '.repeat(10); // > 200 chars
const page = (body: string) => `<html><body><main><p>${body}</p></main></body></html>`;

type Handler = (req: IncomingMessage, res: ServerResponse) => void;
let server: Server;
let port: number;
let handler: Handler;
const seen: { url: string; headers: IncomingHttpHeaders }[] = [];

/** Only the test server's own loopback address is allowed; everything else uses the real policy. */
const allowOnlyTestHost = (ip: string): boolean => (ip === '127.0.0.1' ? false : isBlockedAddress(ip));

/** dns.lookup-shaped fake that honours `options.all` (both callback shapes). */
function fakeLookup(map: Record<string, string[]>, calls: string[] = []) {
  return (host: string, opts: LookupOptions | number | undefined, cb: (...a: unknown[]) => void): void => {
    calls.push(host);
    const all = typeof opts === 'object' && opts !== null && opts.all === true;
    const addrs = map[host];
    if (!addrs) return cb(Object.assign(new Error('ENOTFOUND'), { code: 'ENOTFOUND' }));
    const list: LookupAddress[] = addrs.map((address) => ({ address, family: address.includes(':') ? 6 : 4 }));
    if (all) cb(null, list);
    else cb(null, list[0]!.address, list[0]!.family);
  };
}

const make = (extra: Record<string, unknown> = {}) =>
  new NodeDocFetcher({ isBlockedAddress: allowOnlyTestHost, allowedPorts: [port], timeoutMs: 2000, ...extra });

const base = () => `http://127.0.0.1:${port}`;
const reason = (r: DocFetchResult): string => (r.ok ? 'ok' : r.reason);

beforeAll(async () => {
  server = createServer((req, res) => {
    seen.push({ url: req.url ?? '', headers: req.headers });
    handler(req, res);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  port = (server.address() as AddressInfo).port;
});

afterAll(async () => {
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

beforeEach(() => {
  seen.length = 0;
  handler = (_req, res) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(page(LONG_TEXT));
  };
});

describe('NodeDocFetcher — happy path and request hygiene', () => {
  it('returns readable text for an html page and sends no credentials', async () => {
    const res = await make().fetchText(`${base()}/doc`);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.text).toContain('readable specification paragraph');
    expect(res.truncated).toBe(false);

    const headers = seen[0]!.headers;
    expect(headers.authorization).toBeUndefined();
    expect(headers.cookie).toBeUndefined();
    expect(headers['accept-encoding']).toBe('identity');
  });

  it('accepts text/plain and text/markdown', async () => {
    for (const type of ['text/plain', 'text/markdown; charset=utf-8']) {
      handler = (_req, res) => {
        res.writeHead(200, { 'content-type': type });
        res.end(LONG_TEXT);
      };
      const res = await make().fetchText(`${base()}/doc.md`);
      expect(res.ok, type).toBe(true);
    }
  });
});

describe('NodeDocFetcher — SSRF: scheme, port, address', () => {
  it.each([
    ['ftp', 'ftp://example.com/x'],
    ['file', 'file:///etc/passwd'],
    ['javascript', 'javascript:alert(1)'],
  ])('rejects the %s scheme', async (_l, url) => {
    expect(reason(await make().fetchText(url))).toBe('unsupported_scheme');
    expect(seen).toHaveLength(0);
  });

  it('blocks a non-80/443 port under the default policy (8080) before any connection', async () => {
    const res = await new NodeDocFetcher().fetchText('http://93.184.216.34:8080/x');
    expect(reason(res)).toBe('blocked_port');
  });

  it('blocks an IP-literal URL without calling the lookup', async () => {
    const calls: string[] = [];
    // port 80 allowed so the address check (not the port check) is what fires
    const f = make({ lookup: fakeLookup({}, calls), allowedPorts: [80, port] });
    for (const url of ['http://10.0.0.1/', 'http://169.254.169.254/latest/meta-data/', 'http://[::1]/']) {
      expect(reason(await f.fetchText(url)), url).toBe('blocked_address');
    }
    expect(calls).toEqual([]);
    expect(seen).toHaveLength(0);
  });

  it('blocks a hostname that resolves to a private address (lookup, non-all shape)', async () => {
    const f = make({ lookup: fakeLookup({ 'internal.test': ['10.1.2.3'] }) });
    expect(reason(await f.fetchText(`http://internal.test:${port}/`))).toBe('blocked_address');
    expect(seen).toHaveLength(0);
  });

  it('checks every address of an `all: true` lookup result, not just the first', async () => {
    const f = make({ lookup: fakeLookup({ 'mixed.test': ['127.0.0.1', '10.0.0.1'] }) });
    expect(reason(await f.fetchText(`http://mixed.test:${port}/`))).toBe('blocked_address');
    expect(seen).toHaveLength(0);
  });

  it('connects when a hostname resolves only to allowed addresses (both lookup shapes work)', async () => {
    const f = make({ lookup: fakeLookup({ 'ok.test': ['127.0.0.1'] }) });
    const res = await f.fetchText(`http://ok.test:${port}/doc`);
    expect(res.ok).toBe(true);
    expect(seen[0]!.headers.host).toBe(`ok.test:${port}`);
  });
});

describe('NodeDocFetcher — redirects', () => {
  const redirectTo = (location: string): Handler => (_req, res) => {
    res.writeHead(302, { location });
    res.end();
  };

  it.each([
    ['10.0.0.1', 'http://10.0.0.1:PORT/secret'],
    ['169.254.169.254', 'http://169.254.169.254:PORT/latest/meta-data/'],
    ['[::1]', 'http://[::1]:PORT/'],
    ['::ffff:127.0.0.1 (IPv4-mapped loopback)', 'http://[::ffff:127.0.0.1]:PORT/'],
  ])('blocks a redirect to %s', async (_label, target) => {
    handler = redirectTo(target.replace('PORT', String(port)));
    // allow the target's port so only the address policy can reject it
    const res = await make({ allowedPorts: [port, 80] }).fetchText(`${base()}/start`);
    expect(reason(res)).toBe('blocked_address');
    expect(seen).toHaveLength(1); // the blocked hop was never requested
  });

  it('blocks a redirect to a hostname that resolves to a private address', async () => {
    handler = redirectTo(`http://rebind.test:${port}/`);
    const f = make({ lookup: fakeLookup({ 'rebind.test': ['192.168.0.5'] }) });
    expect(reason(await f.fetchText(`${base()}/start`))).toBe('blocked_address');
    expect(seen).toHaveLength(1);
  });

  it('blocks a redirect to a disallowed port', async () => {
    handler = redirectTo(`http://127.0.0.1:${port + 1}/`);
    expect(reason(await make().fetchText(`${base()}/start`))).toBe('blocked_port');
  });

  it('blocks a redirect to a non-http scheme', async () => {
    handler = redirectTo('file:///etc/passwd');
    expect(reason(await make().fetchText(`${base()}/start`))).toBe('unsupported_scheme');
  });

  it('follows up to 3 redirects and fails on the 4th with too_many_redirects', async () => {
    // r0 → r1 → r2 → r3 → r4: four redirects, never reaching content
    handler = (req, res) => {
      const m = /^\/r(\d)$/.exec(req.url ?? '');
      if (m) {
        res.writeHead(302, { location: `/r${Number(m[1]) + 1}` });
        return res.end();
      }
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end(page(LONG_TEXT));
    };
    expect(reason(await make().fetchText(`${base()}/r0`))).toBe('too_many_redirects');
  });

  it('accepts exactly three redirects', async () => {
    handler = (req, res) => {
      const m = /^\/r(\d)$/.exec(req.url ?? '');
      if (m && Number(m[1]) < 3) {
        res.writeHead(302, { location: `/r${Number(m[1]) + 1}` });
        return res.end();
      }
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end(page(LONG_TEXT));
    };
    const res = await make().fetchText(`${base()}/r0`); // r0→r1→r2→r3 = 3 redirects
    expect(res.ok).toBe(true);
  });

  it('forwards no credentials across a redirect', async () => {
    handler = (req, res) => {
      if (req.url === '/start') {
        res.writeHead(302, { location: '/end' });
        return res.end();
      }
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end(page(LONG_TEXT));
    };
    await make().fetchText(`${base()}/start`);
    expect(seen).toHaveLength(2);
    for (const s of seen) {
      expect(s.headers.authorization).toBeUndefined();
      expect(s.headers.cookie).toBeUndefined();
    }
  });
});

describe('NodeDocFetcher — limits and failure classification', () => {
  it('aborts a slow server with `timeout`', async () => {
    handler = () => {
      /* never answer */
    };
    let closed: Promise<void> = Promise.resolve();
    handler = (req) => {
      closed = new Promise<void>((resolve) => req.socket.on('close', () => resolve()));
    };
    const started = Date.now();
    const res = await make({ timeoutMs: 200 }).fetchText(`${base()}/slow`);
    expect(reason(res)).toBe('timeout');
    expect(Date.now() - started).toBeLessThan(2000);
    // the client must actually tear the socket down, not just stop waiting
    const outcome = await Promise.race([
      closed.then(() => 'closed'),
      new Promise<string>((r) => setTimeout(() => r('open'), 1000)),
    ]);
    expect(outcome).toBe('closed');
  });

  it('times out a server that stalls mid-body', async () => {
    handler = (_req, res) => {
      res.writeHead(200, { 'content-type': 'text/plain' });
      res.write('partial');
      // never end
    };
    expect(reason(await make({ timeoutMs: 200 }).fetchText(`${base()}/stall`))).toBe('timeout');
  });

  it('stops at 1 MB and returns a truncated result', async () => {
    handler = (_req, res) => {
      res.writeHead(200, { 'content-type': 'text/plain' });
      res.end('readable words go here. '.repeat(70_000)); // ~1.6 MB
    };
    const res = await make().fetchText(`${base()}/big`);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.truncated).toBe(true);
    expect(res.text.length).toBeGreaterThan(200);
  });

  it('rejects application/pdf as unsupported_format', async () => {
    handler = (_req, res) => {
      res.writeHead(200, { 'content-type': 'application/pdf' });
      res.end('%PDF-1.7 ' + 'x'.repeat(500));
    };
    expect(reason(await make().fetchText(`${base()}/a.pdf`))).toBe('unsupported_format');
  });

  it.each([401, 403])('maps HTTP %i to requires_auth', async (status) => {
    handler = (_req, res) => {
      res.writeHead(status, { 'content-type': 'text/html' });
      res.end('<html>denied</html>');
    };
    expect(reason(await make().fetchText(`${base()}/private`))).toBe('requires_auth');
  });

  it.each([404, 500])('maps HTTP %i to http_error', async (status) => {
    handler = (_req, res) => {
      res.writeHead(status, { 'content-type': 'text/html' });
      res.end('<html>nope</html>');
    };
    expect(reason(await make().fetchText(`${base()}/x`))).toBe('http_error');
  });

  it.each([
    ['accounts.google.com', 'https://accounts.google.com/ServiceLogin?continue=x'],
    ['a login.* host', 'https://login.example.com/sso'],
  ])('maps a redirect to %s to requires_auth', async (_label, target) => {
    handler = (_req, res) => {
      res.writeHead(302, { location: target });
      res.end();
    };
    // 443 allowed so the login-host rule, not the port rule, is what must decide
    const f = make({ allowedPorts: [port, 443], lookup: fakeLookup({}) });
    expect(reason(await f.fetchText(`${base()}/doc`))).toBe('requires_auth');
  });

  it('maps extracted text under 200 chars to no_readable_content', async () => {
    handler = (_req, res) => {
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end('<html><body><div id="root"></div><script>app()</script></body></html>');
    };
    expect(reason(await make().fetchText(`${base()}/spa`))).toBe('no_readable_content');
  });

  it('maps a refused connection to network_error', async () => {
    const dead = createServer();
    await new Promise<void>((r) => dead.listen(0, '127.0.0.1', r));
    const deadPort = (dead.address() as AddressInfo).port;
    await new Promise<void>((r) => dead.close(() => r()));
    const res = await make({ allowedPorts: [deadPort] }).fetchText(`http://127.0.0.1:${deadPort}/`);
    expect(reason(res)).toBe('network_error');
  });
});
