import { request as httpRequest, type IncomingMessage } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { lookup as dnsLookup, type LookupAddress, type LookupOptions } from 'node:dns';
import { isIP } from 'node:net';
import type { DocFetchFailure, DocFetchResult, DocFetcher } from '@devdigest/shared';
import { isBlockedAddress as defaultIsBlocked } from './ip-policy.js';
import { htmlToText } from './html-to-text.js';

/**
 * SSRF-safe fetch of a public web document as text (Node built-ins only).
 * Every hop (the first request and each redirect) is re-validated: scheme,
 * login host, port, IP literal, then a custom `lookup` that checks EVERY address
 * a hostname resolves to at connect time, which closes the DNS-rebinding window.
 * No credentials are ever sent, and `fetchText` never throws.
 */

const MAX_REDIRECTS = 3;
const MAX_BYTES = 1024 * 1024;
const MIN_TEXT_CHARS = 200;
const DEFAULT_TIMEOUT_MS = 5000;
const DEFAULT_PORTS = [80, 443];
const HTML_TYPES = new Set(['text/html', 'application/xhtml+xml']);
const PLAIN_TYPES = new Set(['text/plain', 'text/markdown', 'text/x-markdown']);

type LookupCallback = (err: NodeJS.ErrnoException | null, address: string | LookupAddress[], family?: number) => void;
export type DocLookup = (hostname: string, options: LookupOptions, callback: LookupCallback) => void;

export interface NodeDocFetcherOptions {
  /** dns.lookup-compatible resolver (tests inject one). */
  lookup?: DocLookup;
  isBlockedAddress?: (ip: string) => boolean;
  allowedPorts?: number[];
  timeoutMs?: number;
}

/** Internal control flow: a hop ended in a known failure. */
class FetchFailure extends Error {
  constructor(readonly reason: DocFetchFailure) {
    super(reason);
  }
}

type HopResult = { redirect: string } | { text: string; truncated: boolean; html: boolean };

export class NodeDocFetcher implements DocFetcher {
  private readonly lookup: DocLookup;
  private readonly isBlocked: (ip: string) => boolean;
  private readonly allowedPorts: number[];
  private readonly timeoutMs: number;

  constructor(opts: NodeDocFetcherOptions = {}) {
    this.lookup = opts.lookup ?? (dnsLookup as unknown as DocLookup);
    this.isBlocked = opts.isBlockedAddress ?? defaultIsBlocked;
    this.allowedPorts = opts.allowedPorts ?? DEFAULT_PORTS;
    this.timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  }

  async fetchText(url: string): Promise<DocFetchResult> {
    try {
      let current = url;
      for (let redirects = 0; ; redirects++) {
        const hop = await this.hop(current);
        if ('redirect' in hop) {
          if (redirects >= MAX_REDIRECTS) return fail('too_many_redirects');
          current = hop.redirect;
          continue;
        }
        const text = hop.html ? htmlToText(hop.text) : hop.text.trim();
        if (text.length < MIN_TEXT_CHARS) return fail('no_readable_content');
        return { ok: true, text, truncated: hop.truncated };
      }
    } catch (err) {
      return fail(err instanceof FetchFailure ? err.reason : 'network_error');
    }
  }

  /** Validates one URL, performs the request and reports a redirect target or the body. */
  private async hop(raw: string): Promise<HopResult> {
    let url: URL;
    try {
      url = new URL(raw);
    } catch {
      throw new FetchFailure('unsupported_scheme');
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new FetchFailure('unsupported_scheme');

    const host = url.hostname.startsWith('[') ? url.hostname.slice(1, -1) : url.hostname;
    const lower = host.toLowerCase();
    if (lower === 'accounts.google.com' || lower.startsWith('login.')) throw new FetchFailure('requires_auth');

    const port = url.port ? Number(url.port) : url.protocol === 'https:' ? 443 : 80;
    if (!this.allowedPorts.includes(port)) throw new FetchFailure('blocked_port');
    if (isIP(host) !== 0 && this.isBlocked(host)) throw new FetchFailure('blocked_address');

    return this.request(url, host, port);
  }

  private request(url: URL, host: string, port: number): Promise<HopResult> {
    return new Promise<HopResult>((resolve, reject) => {
      let settled = false;
      const finish = (fn: () => void): void => {
        if (settled) return;
        settled = true;
        clearTimeout(deadline);
        fn();
      };
      const send = url.protocol === 'https:' ? httpsRequest : httpRequest;
      const req = send(
        {
          hostname: host,
          port,
          path: `${url.pathname}${url.search}`,
          method: 'GET',
          // No Authorization / Cookie, ever; identity keeps the 1 MB cap about wire bytes.
          headers: {
            accept: 'text/html, text/plain, text/markdown;q=0.9, */*;q=0.1',
            'accept-encoding': 'identity',
            'user-agent': 'devdigest-doc-fetcher',
          },
          lookup: this.validatingLookup(),
          timeout: this.timeoutMs,
        },
        (res) => this.onResponse(url, res, req, resolve, reject, finish),
      );
      const deadline = setTimeout(() => finish(() => {
        req.destroy();
        reject(new FetchFailure('timeout'));
      }), this.timeoutMs);
      req.on('timeout', () => finish(() => {
        req.destroy();
        reject(new FetchFailure('timeout'));
      }));
      req.on('error', (err: NodeJS.ErrnoException) =>
        finish(() => reject(err.code === 'EDOCBLOCKED' ? new FetchFailure('blocked_address') : err)),
      );
      req.end();
    });
  }

  private onResponse(
    url: URL,
    res: IncomingMessage,
    req: { destroy: () => void },
    resolve: (r: HopResult) => void,
    reject: (e: unknown) => void,
    finish: (fn: () => void) => void,
  ): void {
    const status = res.statusCode ?? 0;
    if (status >= 300 && status < 400) {
      res.resume();
      const location = res.headers.location;
      if (!location) return finish(() => reject(new FetchFailure('http_error')));
      let next: URL;
      try {
        next = new URL(location, url);
      } catch {
        return finish(() => reject(new FetchFailure('unsupported_scheme')));
      }
      return finish(() => resolve({ redirect: next.href }));
    }
    if (status === 401 || status === 403) {
      res.resume();
      return finish(() => reject(new FetchFailure('requires_auth')));
    }
    if (status < 200 || status >= 300) {
      res.resume();
      return finish(() => reject(new FetchFailure('http_error')));
    }
    const type = (res.headers['content-type'] ?? '').split(';')[0]!.trim().toLowerCase();
    const html = HTML_TYPES.has(type);
    if (!html && !PLAIN_TYPES.has(type)) {
      res.resume();
      return finish(() => reject(new FetchFailure('unsupported_format')));
    }

    const chunks: Buffer[] = [];
    let size = 0;
    res.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_BYTES) {
        chunks.push(chunk.subarray(0, chunk.length - (size - MAX_BYTES)));
        finish(() => resolve({ text: Buffer.concat(chunks).toString('utf8'), truncated: true, html }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    res.on('end', () => finish(() => resolve({ text: Buffer.concat(chunks).toString('utf8'), truncated: false, html })));
    res.on('error', (err) => finish(() => reject(err)));
    res.on('aborted', () => finish(() => reject(new FetchFailure('network_error'))));
  }

  /** `lookup` for `http(s).request`: resolves with `all: true` and refuses if ANY address is blocked. */
  private validatingLookup(): DocLookup {
    return (hostname, options, callback) => {
      this.lookup(hostname, { ...options, all: true }, (err, result, family) => {
        if (err) return callback(err, '');
        const list: LookupAddress[] =
          typeof result === 'string' ? [{ address: result, family: family ?? (result.includes(':') ? 6 : 4) }] : result;
        if (list.length === 0 || list.some((a) => this.isBlocked(a.address))) {
          return callback(Object.assign(new Error('blocked address'), { code: 'EDOCBLOCKED' }), '');
        }
        if (options.all) return callback(null, list);
        const first = list[0]!;
        callback(null, first.address, first.family);
      });
    };
  }
}

const fail = (reason: DocFetchFailure): DocFetchResult => ({ ok: false, reason });
