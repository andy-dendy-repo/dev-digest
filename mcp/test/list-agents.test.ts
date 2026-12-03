import { afterEach, describe, expect, it } from 'vitest';
import { listAgents } from '../src/tools/list-agents.js';
import { agents } from './helpers/fixtures.js';
import { stubApi, stubApiDown, type StubApi } from './helpers/stub-api.js';

let api: StubApi | undefined;
let down: ReturnType<typeof stubApiDown> | undefined;
afterEach(() => {
  api?.restore();
  down?.restore();
  api = undefined;
  down = undefined;
});

describe('list_agents', () => {
  it('never lets a system prompt into the result', async () => {
    api = stubApi({ 'GET /agents': { json: agents } });
    const res = await listAgents.run({ include_disabled: true }, api.deps);
    const serialised = JSON.stringify(res);
    expect(serialised).not.toContain('SECRET PROMPT');
    expect(serialised).not.toContain('system_prompt');
    // Nor the other fields nobody acts on in an editor session.
    expect(serialised).not.toContain('ci_fail_on');
    expect(serialised).not.toContain('strategy');
  });

  it('returns only enabled agents by default', async () => {
    api = stubApi({ 'GET /agents': { json: agents } });
    const res = await listAgents.run({ include_disabled: false }, api.deps);
    expect(res.structuredContent).toEqual({
      count: 1,
      agents: [
        {
          name: 'Security Reviewer',
          id: agents[0]!.id,
          description: agents[0]!.description,
          model: 'claude-opus-5',
          enabled: true,
          skills: 3,
        },
      ],
    });
  });

  it('includes disabled agents on request, and normalises a missing skill count', async () => {
    api = stubApi({ 'GET /agents': { json: agents } });
    const res = await listAgents.run({ include_disabled: true }, api.deps);
    const data = res.structuredContent as { count: number; agents: { name: string; skills: number | null }[] };
    expect(data.count).toBe(2);
    expect(data.agents[1]).toMatchObject({ name: 'Performance Reviewer', enabled: false, skills: null });
  });

  it('returns the agent id, because names carry no uniqueness constraint', async () => {
    api = stubApi({ 'GET /agents': { json: agents } });
    const res = await listAgents.run({ include_disabled: false }, api.deps);
    const data = res.structuredContent as { agents: { id: string }[] };
    expect(data.agents[0]!.id).toBe(agents[0]!.id);
  });

  it('preserves the API ordering rather than sorting it per call', async () => {
    api = stubApi({ 'GET /agents': { json: [agents[1], agents[0]] } });
    const res = await listAgents.run({ include_disabled: true }, api.deps);
    const data = res.structuredContent as { agents: { name: string }[] };
    expect(data.agents.map((a) => a.name)).toEqual(['Performance Reviewer', 'Security Reviewer']);
  });

  it('tells the user how to see disabled agents when every one is off', async () => {
    api = stubApi({ 'GET /agents': { json: [agents[1]] } });
    const res = await listAgents.run({ include_disabled: false }, api.deps);
    expect(res.isError).toBeUndefined();
    expect(res.content[0]!.text).toContain('include_disabled: true');
  });

  it('points at the UI when the workspace has no agents at all', async () => {
    api = stubApi({ 'GET /agents': { json: [] } });
    const res = await listAgents.run({ include_disabled: true }, api.deps);
    expect(res.content[0]!.text).toContain('no reviewer agents configured');
  });

  it('turns an unreachable API into an instruction, not a stack trace', async () => {
    down = stubApiDown();
    const res = await listAgents.run({ include_disabled: false }, down.deps);
    expect(res.isError).toBe(true);
    expect(res.content[0]!.text).toContain('./scripts/dev.sh');
  });

  it('reports a drifted API shape as a contract problem', async () => {
    api = stubApi({ 'GET /agents': { json: [{ id: 'a', name: 'X' }] } });
    const res = await listAgents.run({ include_disabled: false }, api.deps);
    expect(res.isError).toBe(true);
    expect(res.content[0]!.text).toMatch(/does not understand.*out of sync/s);
  });

  it('refuses to follow a redirect — the loopback allowlist would mean nothing', async () => {
    api = stubApi({ 'GET /agents': { json: agents } });
    const init = (globalThis.fetch as unknown as { mock: { calls: [string, RequestInit][] } });
    await listAgents.run({ include_disabled: false }, api.deps);
    expect(init.mock.calls[0]![1]!.redirect).toBe('error');
  });

  it('is declared read-only and closed-world', () => {
    expect(listAgents.config.annotations).toEqual({
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    });
  });
});
