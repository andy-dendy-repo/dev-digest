import { afterEach, describe, expect, it, vi } from 'vitest';
import { waitForRun } from '../src/api/wait-for-run.js';
import { PR_ID, runSummary, RUN_ID } from './helpers/fixtures.js';
import { silentStream, sseStream, stubApi, type Routes, type StubApi } from './helpers/stub-api.js';

let api: StubApi | undefined;
afterEach(() => {
  api?.restore();
  api = undefined;
});

/** Statuses served in order; the last one repeats. */
function statusSequence(statuses: string[]): Routes {
  let i = 0;
  return {
    'GET /pulls/:id/runs': () => {
      const status = statuses[Math.min(i, statuses.length - 1)]!;
      i += 1;
      return { json: [runSummary({ status })] };
    },
    'GET /runs/:id/events': { stream: sseStream([]) },
  };
}

const wait = (over: Partial<Parameters<typeof waitForRun>[1]> = {}) =>
  waitForRun(api!.client, {
    prId: PR_ID,
    runId: RUN_ID,
    timeoutMs: 1_000,
    stallMs: 20,
    sleep: async () => {},
    ...over,
  });

describe('waitForRun', () => {
  it('returns at once for a run that already finished, without opening a stream', async () => {
    api = stubApi(statusSequence(['done']));
    await expect(wait()).resolves.toMatchObject({ outcome: 'terminal' });
    expect(api.calls.filter((c) => c.endsWith('/events'))).toHaveLength(0);
  });

  it('treats failed and cancelled as terminal, not as "keep waiting"', async () => {
    for (const status of ['failed', 'cancelled']) {
      api?.restore();
      api = stubApi(statusSequence([status]));
      const res = await wait();
      expect(res.outcome).toBe('terminal');
      expect(res.run?.status).toBe(status);
    }
  });

  it('confirms the status from the API after the stream ends, never from the stream text', async () => {
    api = stubApi({
      ...statusSequence(['running', 'done']),
      'GET /runs/:id/events': { stream: sseStream(['data: {"status":"done"}\n\n']) },
    });
    const res = await wait();
    expect(res.outcome).toBe('terminal');
    expect(api.calls.filter((c) => c.endsWith('/runs'))).toHaveLength(2);
  });

  it('checks the status on a stalled stream instead of hanging on it', async () => {
    api = stubApi({
      ...statusSequence(['running', 'done']),
      'GET /runs/:id/events': { stream: silentStream() },
    });
    await expect(wait({ stallMs: 10 })).resolves.toMatchObject({ outcome: 'terminal' });
  });

  it('polls when the stream is unavailable', async () => {
    api = stubApi({
      ...statusSequence(['running', 'running', 'done']),
      'GET /runs/:id/events': { status: 503, json: { error: { message: 'gone' } } },
    });
    const res = await wait();
    expect(res.outcome).toBe('terminal');
    expect(api.calls.filter((c) => c.endsWith('/runs')).length).toBeGreaterThanOrEqual(3);
  });

  it('gives up at the deadline and reports the run as unfinished, not as failed', async () => {
    api = stubApi(statusSequence(['running']));
    const res = await wait({ timeoutMs: 30 });
    expect(res.outcome).toBe('timeout');
    expect(res.run?.status).toBe('running');
  });

  it('does not sleep between polls past the deadline', async () => {
    const sleep = vi.fn(async () => {});
    api = stubApi(statusSequence(['running']));
    await wait({ timeoutMs: 0, sleep });
    expect(sleep).not.toHaveBeenCalled();
  });

  it('survives a run that vanished from the list', async () => {
    api = stubApi({
      'GET /pulls/:id/runs': { json: [] },
      'GET /runs/:id/events': { stream: sseStream([]) },
    });
    const res = await wait({ timeoutMs: 0 });
    expect(res).toEqual({ outcome: 'timeout', run: undefined });
  });

  it('treats an unknown status string as "still going" rather than terminal', async () => {
    api = stubApi(statusSequence(['queued']));
    await expect(wait({ timeoutMs: 0 })).resolves.toMatchObject({ outcome: 'timeout' });
  });
});
