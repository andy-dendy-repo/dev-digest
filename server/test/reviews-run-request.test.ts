import { describe, it, expect } from 'vitest';
import type { Agent } from '@devdigest/shared';
import { RunBus } from '../src/platform/sse.js';
import { NotFoundError } from '../src/platform/errors.js';
import { ReviewService } from '../src/modules/reviews/service.js';
import type { NewAgentRun, ReviewPull, ReviewRepoRef } from '../src/modules/reviews/domain.js';
import type { ReviewsPort, RunJob, RunsPort } from '../src/modules/reviews/ports.js';

/**
 * SPEC-03 T5 (AC-1..AC-4, AC-9..AC-11): the run request picks its targets with
 * the precedence all > agentIds > agentId, creates one multi-agent parent for
 * >= 2 targets (and none for one), links every child, and returns before the
 * executor finishes. Hermetic: in-memory fakes of the service ports.
 */

const WS = 'ws-1';
const PULL: ReviewPull = {
  id: 'pr-1',
  repoId: 'repo-1',
  number: 7,
  title: 'T',
  author: 'a',
  base: 'main',
  headSha: 'abc',
  body: null,
};
const REPO: ReviewRepoRef = { id: 'repo-1', owner: 'acme', name: 'api' };

function agent(id: string, enabled = true): Agent {
  return {
    id,
    name: id.toUpperCase(),
    description: '',
    provider: 'openai',
    model: 'gpt-4.1',
    system_prompt: 'p',
    output_schema: null,
    enabled,
    version: 1,
    strategy: 'single-pass',
    ci_fail_on: 'critical',
    repo_intel: true,
  };
}

// a, b, c enabled; d disabled
const AGENTS = [agent('a'), agent('b'), agent('c'), agent('d', false)];

function makeService(opts: { executor?: () => Promise<void> } = {}) {
  const created: NewAgentRun[] = [];
  const parents: { workspaceId: string; prId: string }[] = [];
  const executed: RunJob[][] = [];

  const runs = {
    async createAgentRun(values: NewAgentRun) {
      created.push(values);
      return `run-${created.length}`;
    },
  } as unknown as RunsPort;

  const service = new ReviewService({
    reviews: {} as ReviewsPort,
    runs,
    pulls: {
      getPull: async (ws: string, prId: string) => (ws === WS && prId === PULL.id ? PULL : undefined),
      getRepo: async (id: string) => (id === REPO.id ? REPO : undefined),
      getPrFiles: async () => [],
    },
    agents: {
      listEnabled: async () => AGENTS.filter((x) => x.enabled),
      getById: async (ws: string, id: string) => (ws === WS ? AGENTS.find((x) => x.id === id) : undefined),
    },
    multiAgentRuns: {
      createMultiAgentRun: async (workspaceId: string, prId: string) => {
        parents.push({ workspaceId, prId });
        return `ma-${parents.length}`;
      },
    },
    runBus: new RunBus(),
    executor: {
      executeRuns: async (_ws, _pull, _repo, jobs) => {
        executed.push(jobs);
        await opts.executor?.();
      },
    },
  });
  return { service, created, parents, executed };
}

/** What the route does: resolve targets, then start the run. */
async function start(
  service: ReviewService,
  req: { agentId?: string; agentIds?: string[]; all?: boolean },
  prId = PULL.id,
) {
  const targets = await service.resolveTargets(WS, req);
  return service.runReview(WS, prId, targets);
}

describe('review run request: targets and multi-agent parent', () => {
  it('two or more agents create one parent and link every child run to it', async () => {
    const { service, created, parents } = makeService();

    const res = await start(service, { agentIds: ['a', 'b', 'c'] });

    expect(parents).toEqual([{ workspaceId: WS, prId: PULL.id }]);
    expect(created.map((c) => c.agentId)).toEqual(['a', 'b', 'c']);
    expect(created.every((c) => c.multiAgentRunId === 'ma-1')).toBe(true);
    expect(res.multiAgentRunId).toBe('ma-1');
    expect(res.runs.map((r) => r.agent_id)).toEqual(['a', 'b', 'c']);
  });

  it('exactly one target creates no parent and links nothing (agentId, one-element agentIds, one enabled agent)', async () => {
    for (const req of [{ agentId: 'a' }, { agentIds: ['b'] }, { agentIds: ['b', 'b'] }]) {
      const { service, created, parents } = makeService();
      const res = await start(service, req);
      expect(parents).toEqual([]);
      expect(created).toHaveLength(1);
      expect(created[0]!.multiAgentRunId ?? null).toBeNull();
      expect(res.multiAgentRunId).toBeNull();
    }
  });

  it('all creates a parent over the enabled agents only', async () => {
    const { service, created, parents } = makeService();
    const res = await start(service, { all: true });
    expect(created.map((c) => c.agentId)).toEqual(['a', 'b', 'c']);
    expect(parents).toHaveLength(1);
    expect(res.multiAgentRunId).toBe('ma-1');
  });

  it('precedence: all over agentIds over agentId', async () => {
    const withAll = makeService();
    await start(withAll.service, { all: true, agentIds: ['d'], agentId: 'd' });
    expect(withAll.created.map((c) => c.agentId)).toEqual(['a', 'b', 'c']);

    const withIds = makeService();
    await start(withIds.service, { agentIds: ['b', 'c'], agentId: 'a' });
    expect(withIds.created.map((c) => c.agentId)).toEqual(['b', 'c']);
  });

  it('a repeated id counts as one agent', async () => {
    const { service, created, parents } = makeService();
    await start(service, { agentIds: ['a', 'b', 'a', 'b', 'a'] });
    expect(created.map((c) => c.agentId)).toEqual(['a', 'b']);
    expect(parents).toHaveLength(1);
  });

  it('an unknown or foreign id rejects the whole request with not found and creates nothing', async () => {
    const { service, created, parents, executed } = makeService();

    await expect(start(service, { agentIds: ['a', 'ghost', 'b'] })).rejects.toBeInstanceOf(NotFoundError);

    expect(created).toEqual([]);
    expect(parents).toEqual([]);
    expect(executed).toEqual([]);
  });

  it('a PR that is not in the workspace creates no parent and no run', async () => {
    const { service, created, parents, executed } = makeService();

    await expect(start(service, { agentIds: ['a', 'b'] }, 'pr-foreign')).rejects.toBeInstanceOf(NotFoundError);

    expect(parents).toEqual([]);
    expect(created).toEqual([]);
    expect(executed).toEqual([]);
  });

  it('returns the run ids before the executor finishes', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const { service, executed } = makeService({ executor: () => gate });

    const res = await start(service, { agentIds: ['a', 'b'] });

    // runReview resolved while the executor is still pending
    expect(res.runs).toHaveLength(2);
    expect(res.multiAgentRunId).toBe('ma-1');
    expect(executed).toHaveLength(1);
    expect(executed[0]!.map((j) => j.runId)).toEqual(res.runs.map((r) => r.run_id));
    release();
  });
});
