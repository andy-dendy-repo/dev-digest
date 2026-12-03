import type { ApiClient } from './client.js';
import { isTerminal, type ApiRunSummary } from '../contracts.js';

export interface WaitResult {
  outcome: 'terminal' | 'timeout';
  run: ApiRunSummary | undefined;
}

export interface WaitOptions {
  prId: string;
  runId: string;
  timeoutMs: number;
  stallMs: number;
  /** Injected in tests so they do not sleep. */
  sleep?: (ms: number) => Promise<void>;
}

const POLL_INTERVAL_MS = 3_000;
const defaultSleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/**
 * Block until a run reaches a terminal state, or the deadline passes.
 *
 * Built on the SSE stream rather than polling for one reason: `/runs/:id/events`
 * is the only route the API exempts from its 120 requests/minute limit, and the
 * web UI polls the same bucket every 4 s while a PR page is open. Polling here
 * at a useful interval would cost ~40-60 requests per review and start handing
 * the user 429s in their browser.
 *
 * What the stream does NOT give us is a terminal event: the server just ends
 * the response, and an ended response is indistinguishable from the API dying.
 * So the stream is only ever a hint that something changed — the status always
 * comes from `GET /pulls/:id/runs` afterwards. Three places make that call:
 * when the stream ends, when it goes quiet for `stallMs`, and once more if the
 * run is still `running` (the API may have restarted, or `cancelRun` may have
 * completed the bus ahead of the executor).
 */
export async function waitForRun(client: ApiClient, opts: WaitOptions): Promise<WaitResult> {
  const sleep = opts.sleep ?? defaultSleep;
  const deadline = Date.now() + opts.timeoutMs;
  const remaining = (): number => deadline - Date.now();

  const status = async (): Promise<ApiRunSummary | undefined> => {
    const runs = await client.runsForPull(opts.prId);
    return runs.find((r) => r.run_id === opts.runId);
  };

  // A run that finished before we got here replays instantly; check first so a
  // fast review never pays for a stream it does not need.
  const initial = await status();
  if (isTerminal(initial?.status)) return { outcome: 'terminal', run: initial };

  const settled = await followStream(client, opts, deadline, status);
  if (settled) return { outcome: 'terminal', run: settled };

  // The stream ended (or never opened) without a terminal status. Fall back to
  // polling: a dead API shows up here as the reaper's `failed`, not as a hang.
  while (remaining() > 0) {
    const run = await status();
    if (isTerminal(run?.status)) return { outcome: 'terminal', run };
    await sleep(Math.min(POLL_INTERVAL_MS, Math.max(remaining(), 0)));
  }
  return { outcome: 'timeout', run: await status() };
}

/**
 * Read the event stream until it ends, stalls or the deadline passes.
 * Resolves with the run summary if a status check during the follow already
 * found it terminal, otherwise `undefined` to hand over to polling.
 */
async function followStream(
  client: ApiClient,
  opts: WaitOptions,
  deadline: number,
  status: () => Promise<ApiRunSummary | undefined>,
): Promise<ApiRunSummary | undefined> {
  const controller = new AbortController();
  const overall = setTimeout(() => controller.abort(), Math.max(deadline - Date.now(), 0));

  let body: ReadableStream<Uint8Array> | null;
  try {
    body = await client.runEvents(opts.runId, controller.signal);
  } catch {
    // No stream (route unavailable, connection refused mid-flight): polling
    // handles it, and an unreachable API surfaces there with a better message.
    clearTimeout(overall);
    return undefined;
  }
  if (!body) {
    clearTimeout(overall);
    return undefined;
  }

  const reader = body.getReader();
  try {
    for (;;) {
      const quiet = withTimeout(reader.read(), opts.stallMs);
      const next = await quiet;

      if (next === TIMED_OUT) {
        // Silent for stallMs. One status check; keep reading if still running.
        const run = await status();
        if (isTerminal(run?.status)) return run;
        if (Date.now() >= deadline) return undefined;
        continue;
      }
      if (next.done) return await terminalOrUndefined(status);
      // Bytes arrived: the run is alive. Their content does not matter here —
      // the authoritative status comes from the API, not from the log text.
    }
  } catch {
    // Aborted by the deadline, or the connection dropped. Either way the
    // caller's polling loop decides what the run's state really is.
    return undefined;
  } finally {
    clearTimeout(overall);
    controller.abort();
    reader.cancel().catch(() => {});
  }
}

async function terminalOrUndefined(
  status: () => Promise<ApiRunSummary | undefined>,
): Promise<ApiRunSummary | undefined> {
  const run = await status();
  return isTerminal(run?.status) ? run : undefined;
}

const TIMED_OUT = Symbol('timed-out');

/** Race a promise against a delay without leaving the timer running. */
function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T | typeof TIMED_OUT> {
  let timer: NodeJS.Timeout;
  const delay = new Promise<typeof TIMED_OUT>((resolve) => {
    timer = setTimeout(() => resolve(TIMED_OUT), ms);
  });
  return Promise.race([promise, delay]).finally(() => clearTimeout(timer));
}
