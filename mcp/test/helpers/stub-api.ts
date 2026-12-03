import { vi } from 'vitest';
import { ApiClient } from '../../src/api/client.js';
import { Resolver } from '../../src/resolve.js';
import type { ToolDeps } from '../../src/tools/tool.js';

/**
 * A DevDigest API that never leaves the process.
 *
 * `ApiClient` is the only module that touches `fetch`, so stubbing the global
 * is enough to drive every tool from its real entry point — schema parsing,
 * error mapping and all — without a server, a database or a network.
 */

export const BASE_URL = 'http://127.0.0.1:3001';

export interface StubRequest {
  method: string;
  path: string;
  body: unknown;
  signal: AbortSignal | null;
}

export interface StubResponse {
  status?: number;
  /** JSON body. Ignored when `stream` is set. */
  json?: unknown;
  /** Raw text body, for responses that are not JSON. */
  text?: string;
  /** An SSE body; the response is returned with no `content-length`. */
  stream?: ReadableStream<Uint8Array>;
}

export type RouteHandler = StubResponse | ((req: StubRequest) => StubResponse | Promise<StubResponse>);

/** Keyed by `"GET /agents"`; `:param` matches one path segment. */
export type Routes = Record<string, RouteHandler>;

export interface StubApi {
  /** Every request made, as `"GET /agents"`, in order. */
  calls: string[];
  /** Full request records, for assertions on bodies. */
  requests: StubRequest[];
  client: ApiClient;
  resolver: Resolver;
  deps: ToolDeps;
  /** Swap the route table mid-test (a run that finishes on the second poll). */
  setRoutes: (routes: Routes) => void;
  restore: () => void;
}

function matches(pattern: string, actual: string): boolean {
  const p = pattern.split('/');
  const a = actual.split('/');
  if (p.length !== a.length) return false;
  return p.every((seg, i) => seg.startsWith(':') || seg === a[i]);
}

export function stubApi(initial: Routes, deps: Partial<ToolDeps> = {}): StubApi {
  let routes = initial;
  const calls: string[] = [];
  const requests: StubRequest[] = [];

  const fetchStub = vi.fn(async (input: Parameters<typeof fetch>[0], init?: RequestInit): Promise<Response> => {
    const url = new URL(String(input));
    const method = (init?.method ?? 'GET').toUpperCase();
    const key = `${method} ${url.pathname}`;
    calls.push(key);

    const req: StubRequest = {
      method,
      path: url.pathname,
      body: typeof init?.body === 'string' ? JSON.parse(init.body) : null,
      signal: init?.signal ?? null,
    };
    requests.push(req);

    const entry = Object.entries(routes).find(([pattern]) => matches(pattern, key));
    if (!entry) {
      // A missing route is a test bug, not a 404: say which one, loudly.
      throw new Error(`stubApi: no route for "${key}". Routes: ${Object.keys(routes).join(', ')}`);
    }

    const handler = entry[1];
    const res = typeof handler === 'function' ? await handler(req) : handler;
    const status = res.status ?? 200;

    if (res.stream) {
      return new Response(res.stream, { status, headers: { 'content-type': 'text/event-stream' } });
    }
    if (res.text !== undefined) {
      return new Response(res.text, { status, headers: { 'content-type': 'text/plain' } });
    }
    return new Response(JSON.stringify(res.json ?? null), {
      status,
      headers: { 'content-type': 'application/json' },
    });
  });

  vi.stubGlobal('fetch', fetchStub);

  const client = new ApiClient(BASE_URL, 5_000);
  const resolver = new Resolver(client);
  return {
    calls,
    requests,
    client,
    resolver,
    deps: { client, resolver, maxChars: 40_000, stallMs: 50, ...deps },
    setRoutes: (next) => {
      routes = next;
    },
    restore: () => vi.unstubAllGlobals(),
  };
}

/** `fetch` itself throws — the dev stack is not running. */
export function stubApiDown(): { deps: ToolDeps; restore: () => void } {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => {
      const err = new TypeError('fetch failed');
      (err as Error & { cause?: unknown }).cause = { code: 'ECONNREFUSED' };
      throw err;
    }),
  );
  const client = new ApiClient(BASE_URL, 5_000);
  return {
    deps: { client, resolver: new Resolver(client), maxChars: 40_000, stallMs: 50 },
    restore: () => vi.unstubAllGlobals(),
  };
}

/** An SSE body that emits the given chunks and ends. */
export function sseStream(chunks: string[] = []): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      for (const c of chunks) controller.enqueue(encoder.encode(c));
      controller.close();
    },
  });
}

/** An SSE body that never emits and never ends — the stall path. */
export function silentStream(): ReadableStream<Uint8Array> {
  return new ReadableStream({ start() {} });
}
