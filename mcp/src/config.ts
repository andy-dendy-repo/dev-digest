import * as z from 'zod/v4';

/**
 * Environment of the MCP process. Read once, in `main.ts`.
 *
 * `DEVDIGEST_API_URL` is restricted to loopback on purpose. The DevDigest API
 * has no authentication — it is protected only by being local — so an env var
 * that could point this server anywhere would turn it into a way to make
 * requests to arbitrary hosts with the user's machine behind them.
 */
const LOOPBACK = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);

const Env = z.object({
  DEVDIGEST_API_URL: z.string().default('http://127.0.0.1:3001'),
  /** Per-request timeout for ordinary API calls (the run wait has its own). */
  DEVDIGEST_MCP_REQUEST_TIMEOUT_MS: z.coerce.number().int().min(1_000).max(120_000).default(15_000),
  /** How long the run wait sits on a silent SSE stream before checking status. */
  DEVDIGEST_MCP_STALL_MS: z.coerce.number().int().min(1_000).max(120_000).default(20_000),
  /** Upper bound on the characters any one tool may return. */
  DEVDIGEST_MCP_MAX_CHARS: z.coerce.number().int().min(1_000).max(200_000).default(40_000),
});

export interface McpConfig {
  apiUrl: string;
  requestTimeoutMs: number;
  stallMs: number;
  maxChars: number;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): McpConfig {
  const parsed = Env.safeParse(env);
  if (!parsed.success) {
    // Every issue, not just the first: this process is spawned by an editor,
    // so each one withheld costs the user another restart to discover.
    const lines = parsed.error.issues.map(
      (issue) => `${issue.path.join('.') || 'env'} — ${issue.message}`,
    );
    throw new Error(`Bad DevDigest MCP configuration:\n  ${lines.join('\n  ')}`);
  }

  const raw = parsed.data.DEVDIGEST_API_URL.replace(/\/+$/, '');
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(`DEVDIGEST_API_URL is not a URL: "${raw}". Expected e.g. http://127.0.0.1:3001`);
  }
  if (!LOOPBACK.has(url.hostname)) {
    throw new Error(
      `DEVDIGEST_API_URL must point at this machine (127.0.0.1 or localhost), got "${url.hostname}". ` +
        'The DevDigest API has no authentication, so this server only ever talks to a local one.',
    );
  }

  return {
    apiUrl: raw,
    requestTimeoutMs: parsed.data.DEVDIGEST_MCP_REQUEST_TIMEOUT_MS,
    stallMs: parsed.data.DEVDIGEST_MCP_STALL_MS,
    maxChars: parsed.data.DEVDIGEST_MCP_MAX_CHARS,
  };
}
