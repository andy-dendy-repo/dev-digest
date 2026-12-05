import { afterEach, describe, expect, it } from 'vitest';
import { ApiClient } from '../src/api/client.js';
import { Resolver } from '../src/resolve.js';
import { BASE_URL, stubApi, type StubApi } from './helpers/stub-api.js';
import { agents, AGENT_ID, pull, PR_ID, REPO_ID, repos } from './helpers/fixtures.js';

let api: StubApi | undefined;
afterEach(() => api?.restore());

const base = {
  'GET /repos': { json: repos },
  'GET /repos/:id/pulls/:number': { json: pull },
  'GET /agents': { json: agents },
};

describe('repoId', () => {
  it('maps owner/name to the uuid, ignoring case', async () => {
    api = stubApi(base);
    await expect(api.resolver.repoId('ACME/Payments-API')).resolves.toBe(REPO_ID);
  });

  it('lists what it does know when the name is wrong', async () => {
    api = stubApi(base);
    await expect(api.resolver.repoId('acme/nope')).rejects.toThrow(
      /does not know the repository "acme\/nope".*acme\/payments-api/s,
    );
  });

  it('says how to fix an empty workspace instead of listing nothing', async () => {
    api = stubApi({ 'GET /repos': { json: [] } });
    await expect(api.resolver.repoId('acme/payments-api')).rejects.toThrow(/no repositories imported yet/);
  });
});

describe('agent', () => {
  it('resolves by exact name', async () => {
    api = stubApi(base);
    await expect(api.resolver.agent('Security Reviewer')).resolves.toMatchObject({ id: AGENT_ID });
  });

  it('resolves by id without consulting the names', async () => {
    api = stubApi(base);
    await expect(api.resolver.agent(AGENT_ID)).resolves.toMatchObject({ name: 'Security Reviewer' });
  });

  it('resolves case- and whitespace-insensitively', async () => {
    api = stubApi(base);
    await expect(api.resolver.agent('  security reviewer ')).resolves.toMatchObject({ id: AGENT_ID });
  });

  it('refuses to guess between two agents of the same name, and gives the ids', async () => {
    api = stubApi({
      ...base,
      'GET /agents': { json: [agents[0], { ...agents[0], id: 'other-id' }] },
    });
    await expect(api.resolver.agent('Security Reviewer')).rejects.toThrow(
      /More than one agent is named .*Pass one of these ids instead.*other-id/s,
    );
  });

  it('lists the configured names, marking disabled ones, when the name is unknown', async () => {
    api = stubApi(base);
    await expect(api.resolver.agent('security')).rejects.toThrow(
      /no agent called "security".*Security Reviewer, Performance Reviewer \(disabled\)/s,
    );
  });

  it('points at the UI when nothing is configured', async () => {
    api = stubApi({ ...base, 'GET /agents': { json: [] } });
    await expect(api.resolver.agent('anything')).rejects.toThrow(/no reviewer agents configured/);
  });
});

describe('caching', () => {
  it('fetches repos and agents once inside the TTL', async () => {
    api = stubApi(base);
    await api.resolver.repoId('acme/payments-api');
    await api.resolver.repoId('acme/billing-ui');
    await api.resolver.agent(AGENT_ID);
    await api.resolver.agent('Security Reviewer');
    expect(api.calls.filter((c) => c === 'GET /repos')).toHaveLength(1);
    expect(api.calls.filter((c) => c === 'GET /agents')).toHaveLength(1);
  });

  it('refetches once the entry is older than the TTL', async () => {
    api = stubApi(base);
    let now = 0;
    const resolver = new Resolver(new ApiClient(BASE_URL, 5_000), () => now);
    await resolver.repoId('acme/payments-api');
    now = 61_000;
    await resolver.repoId('acme/payments-api');
    expect(api.calls.filter((c) => c === 'GET /repos')).toHaveLength(2);
  });

  it('does not cache pull lookups — a PR number is cheap and its id can appear later', async () => {
    api = stubApi(base);
    await api.resolver.pull('acme/payments-api', 482);
    await api.resolver.pull('acme/payments-api', 482);
    const lookups = api.calls.filter((c) => c.includes('/pulls/'));
    expect(lookups).toHaveLength(2);
  });
});

describe('pullId', () => {
  it('returns the stored uuid', async () => {
    api = stubApi(base);
    await expect(api.resolver.pullId(REPO_ID, 'acme/payments-api', 482)).resolves.toBe(PR_ID);
  });

  it('explains how to fix a pull the API knows but has not stored an id for', async () => {
    api = stubApi({ ...base, 'GET /repos/:id/pulls/:number': { json: { ...pull, id: null } } });
    await expect(api.resolver.pullId(REPO_ID, 'acme/payments-api', 482)).rejects.toThrow(
      /has not stored an id for it/,
    );
  });
});
