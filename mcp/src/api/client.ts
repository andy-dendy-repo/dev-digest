import * as z from 'zod/v4';
import {
  ApiAgent,
  ApiBlastRadius,
  ApiConventionsView,
  ApiErrorBody,
  ApiPull,
  ApiRepo,
  ApiReview,
  ApiReviewRunResponse,
  ApiRunSummary,
} from '../contracts.js';
import { ApiContractError, ApiStatusError, ApiUnreachableError, statusMessage } from './errors.js';

/**
 * The request shape this client actually sends. Narrower than `RequestInit` on
 * purpose: its `headers` may be a `Headers` or a `string[][]`, and both spread
 * to `{}` in `fetchOrThrow`, so the wider type would permit a caller whose
 * headers vanish without a word.
 */
interface ApiRequestInit {
  method: 'GET' | 'POST';
  headers?: Record<string, string>;
  body?: string;
  signal?: AbortSignal;
}

/**
 * The only module in this package that performs HTTP.
 *
 * Everything else receives an `ApiClient` and calls typed methods, which is
 * what makes "the MCP package is an HTTP client of the API, not a second copy
 * of its logic" a checkable statement rather than a claim — see
 * `.dependency-cruiser.cjs` and `test/no-direct-fetch.test.ts`.
 */
export class ApiClient {
  constructor(
    private readonly baseUrl: string,
    private readonly timeoutMs: number,
  ) {}

  // ---- tools ---------------------------------------------------------------

  listAgents(): Promise<z.infer<typeof ApiAgent>[]> {
    return this.get('/agents', z.array(ApiAgent));
  }

  listRepos(): Promise<z.infer<typeof ApiRepo>[]> {
    return this.get('/repos', z.array(ApiRepo));
  }

  pullByNumber(repoId: string, number: number): Promise<z.infer<typeof ApiPull>> {
    return this.get(`/repos/${encodeURIComponent(repoId)}/pulls/${number}`, ApiPull);
  }

  conventions(repoId: string): Promise<z.infer<typeof ApiConventionsView>> {
    return this.get(`/repos/${encodeURIComponent(repoId)}/conventions`, ApiConventionsView);
  }

  runsForPull(prId: string): Promise<z.infer<typeof ApiRunSummary>[]> {
    return this.get(`/pulls/${encodeURIComponent(prId)}/runs`, z.array(ApiRunSummary));
  }

  reviewForRun(runId: string): Promise<z.infer<typeof ApiReview>> {
    return this.get(`/runs/${encodeURIComponent(runId)}/review`, ApiReview);
  }

  blastForPull(prId: string): Promise<z.infer<typeof ApiBlastRadius>> {
    return this.get(`/pulls/${encodeURIComponent(prId)}/blast`, ApiBlastRadius);
  }

  startReview(prId: string, agentId: string): Promise<z.infer<typeof ApiReviewRunResponse>> {
    return this.post(`/pulls/${encodeURIComponent(prId)}/review`, { agentId }, ApiReviewRunResponse);
  }

  /**
   * The run's SSE event stream, as a raw response body.
   *
   * Returned unparsed on purpose: the caller reads it only to learn that the
   * run is still producing output, and `wait-for-run.ts` owns the framing.
   * The route is exempt from the API's rate limit, which is why waiting is
   * built on it rather than on polling.
   */
  async runEvents(runId: string, signal: AbortSignal): Promise<ReadableStream<Uint8Array> | null> {
    const res = await this.fetchOrThrow(`/runs/${encodeURIComponent(runId)}/events`, {
      method: 'GET',
      headers: { accept: 'text/event-stream' },
      signal,
    });
    if (!res.ok) {
      await res.body?.cancel();
      throw new ApiStatusError(res.status, statusMessage(res.status, `/runs/${runId}/events`));
    }
    return res.body;
  }

  // ---- plumbing ------------------------------------------------------------

  private async get<T>(path: string, schema: z.ZodType<T>): Promise<T> {
    return this.request(path, { method: 'GET' }, schema);
  }

  private async post<T>(path: string, body: unknown, schema: z.ZodType<T>): Promise<T> {
    return this.request(
      path,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      },
      schema,
    );
  }

  private async request<T>(path: string, init: ApiRequestInit, schema: z.ZodType<T>): Promise<T> {
    const timeout = AbortSignal.timeout(this.timeoutMs);
    const res = await this.fetchOrThrow(path, { ...init, signal: timeout });

    if (!res.ok) {
      throw new ApiStatusError(res.status, statusMessage(res.status, path, await serverMessage(res)));
    }

    let payload: unknown;
    try {
      payload = await res.json();
    } catch {
      throw new ApiContractError(path, 'the body was not JSON');
    }

    const parsed = schema.safeParse(payload);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      const where = issue?.path.length ? issue.path.join('.') : '(root)';
      throw new ApiContractError(path, `${where}: ${issue?.message ?? 'unexpected shape'}`);
    }
    return parsed.data;
  }

  /** `fetch`, with a connection failure turned into the one error worth reading. */
  private async fetchOrThrow(path: string, init: ApiRequestInit): Promise<Response> {
    try {
      return await fetch(`${this.baseUrl}${path}`, {
        ...init,
        // No Origin header: the API's local-only guard passes requests without
        // one, which is exactly how a non-browser client is meant to arrive.
        headers: { accept: 'application/json', ...(init.headers ?? {}) },
        // The loopback allowlist in config.ts restricts where this client may
        // be pointed; following a redirect would let the target move it
        // somewhere else after the fact. Refuse instead.
        redirect: 'error',
      });
    } catch (err) {
      if (err instanceof Error && err.name === 'TimeoutError') {
        throw new ApiStatusError(
          504,
          `The DevDigest API did not answer ${path} within ${this.timeoutMs} ms. It may be busy indexing; try again shortly.`,
        );
      }
      // An abort we asked for (the run wait giving up) is not an outage.
      if (err instanceof Error && err.name === 'AbortError') throw err;
      throw new ApiUnreachableError(this.baseUrl, err);
    }
  }
}

/** Best-effort read of the API's `{ error: { message } }` envelope. */
async function serverMessage(res: Response): Promise<string | null> {
  try {
    const parsed = ApiErrorBody.safeParse(await res.json());
    return parsed.success ? (parsed.data.error.message ?? null) : null;
  } catch {
    return null;
  }
}
