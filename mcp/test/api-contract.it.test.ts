import * as z from 'zod/v4';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  ApiAgent,
  ApiBlastRadius,
  ApiConventionsView,
  ApiPull,
  ApiRepo,
  ApiReview,
  ApiRunSummary,
} from '../src/contracts.js';

/**
 * Drift detector for the second copy of the contracts.
 *
 * `src/contracts.ts` describes the API in zod 4 because the MCP SDK requires
 * it, while the server's own contracts are zod 3 — so the two cannot be one
 * file, and a rename server-side would otherwise surface as a confusing
 * "response this MCP build does not understand" in somebody's editor. This
 * test parses real responses with the real schemas.
 *
 * It needs a running stack (`./scripts/dev.sh`) with seeded data and skips
 * itself without one, the same way the server's integration suites skip
 * without Docker. It starts no review: that would need a model key and cost
 * money.
 */

const API = process.env.DEVDIGEST_API_URL ?? 'http://127.0.0.1:3001';
const REPO = 'acme/payments-api';
const PR_NUMBER = 482;

async function apiAvailable(): Promise<boolean> {
  try {
    const res = await fetch(`${API}/health`, { signal: AbortSignal.timeout(1_500) });
    return res.ok;
  } catch {
    return false;
  }
}

const live = await apiAvailable();
if (!live) {
  console.warn(`[api-contract] skipped: no DevDigest API at ${API}. Start it with ./scripts/dev.sh.`);
}
const d = live ? describe : describe.skip;

async function json(path: string): Promise<unknown> {
  const res = await fetch(`${API}${path}`, { headers: { accept: 'application/json' } });
  expect(res.ok, `${path} answered ${res.status}`).toBe(true);
  return res.json();
}

/** Parse, and report a mismatch as the path a reader can go and look at. */
function check<T>(schema: z.ZodType<T>, payload: unknown, what: string): T {
  const parsed = schema.safeParse(payload);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new Error(
      `${what} no longer matches mcp/src/contracts.ts at "${issue?.path.join('.') || '(root)'}": ` +
        `${issue?.message}. Update the schema, and check whether a tool surfaced that field.`,
    );
  }
  return parsed.data;
}

d('the live API still matches this package\'s schemas', () => {
  let repoId = '';
  let prId = '';

  beforeAll(async () => {
    const repos = check(z.array(ApiRepo), await json('/repos'), 'GET /repos');
    repoId = repos.find((r) => r.full_name === REPO)?.id ?? '';
    expect(repoId, `${REPO} is not imported — run ./scripts/dev.sh to seed it`).not.toBe('');

    const pull = check(ApiPull, await json(`/repos/${repoId}/pulls/${PR_NUMBER}`), 'the PR lookup');
    expect(pull.id, 'the lookup route must return a usable id').toBeTruthy();
    prId = pull.id!;
  });

  it('GET /agents matches ApiAgent', async () => {
    const agents = check(z.array(ApiAgent), await json('/agents'), 'GET /agents');
    expect(agents.length).toBeGreaterThan(0);
  });

  it('GET /repos/:id/pulls/:number matches ApiPull', async () => {
    const pull = check(ApiPull, await json(`/repos/${repoId}/pulls/${PR_NUMBER}`), 'the PR lookup');
    expect(pull.number).toBe(PR_NUMBER);
  });

  it('GET /repos/:id/conventions matches ApiConventionsView', async () => {
    check(ApiConventionsView, await json(`/repos/${repoId}/conventions`), 'GET /repos/:id/conventions');
  });

  it('GET /pulls/:id/blast matches ApiBlastRadius', async () => {
    check(ApiBlastRadius, await json(`/pulls/${prId}/blast`), 'GET /pulls/:id/blast');
  });

  it('GET /pulls/:id/runs matches ApiRunSummary', async () => {
    check(z.array(ApiRunSummary), await json(`/pulls/${prId}/runs`), 'GET /pulls/:id/runs');
  });

  it('GET /runs/:id/review matches ApiReview, once a run has produced one', async () => {
    const runs = check(z.array(ApiRunSummary), await json(`/pulls/${prId}/runs`), 'GET /pulls/:id/runs');
    const done = runs.find((r) => r.status === 'done');
    if (!done) {
      // The expected state of a freshly seeded stack: the seed writes a review
      // with no run behind it. Reviewing the PR here would spend a model key.
      console.warn('[api-contract] no finished run on the seeded PR; /runs/:id/review not checked.');
      return;
    }
    check(ApiReview, await json(`/runs/${done.run_id}/review`), 'GET /runs/:id/review');
  });
});
