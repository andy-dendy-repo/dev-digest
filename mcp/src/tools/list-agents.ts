import * as z from 'zod/v4';
import { guard, toolOk, type ToolDefinition } from './tool.js';

const Input = z.object({
  include_disabled: z
    .boolean()
    .default(false)
    .describe('Include agents that are turned off. A disabled agent cannot be run.'),
});

/**
 * `GET /agents` returns each agent's full `system_prompt` — roughly 5 KB per
 * agent, ~20 KB across the four seeded ones. None of it is actionable in an
 * editor session, so the projection below is the whole point of this tool.
 */
export const listAgents: ToolDefinition<typeof Input> = guard({
  name: 'list_agents',
  config: {
    title: 'List reviewer agents',
    description:
      'List the reviewer agents configured in this DevDigest workspace. Call this before ' +
      'run_agent_on_pr to get a valid agent name — names are workspace-specific and not guessable. ' +
      "Returns each agent's name, what it reviews, and its model. Reads local state only: no model " +
      'call, no cost.',
    inputSchema: Input,
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  run: async ({ include_disabled }, { client }) => {
    const all = await client.listAgents();
    const agents = (include_disabled ? all : all.filter((a) => a.enabled)).map((a) => ({
      name: a.name,
      // A uuid in output, deliberately: agent names have no uniqueness
      // constraint, so an ambiguous name is only resolvable with the id.
      id: a.id,
      description: a.description,
      model: a.model,
      enabled: a.enabled,
      skills: a.skill_count ?? null,
    }));

    if (agents.length === 0) {
      return toolOk(
        { count: 0, agents: [] },
        include_disabled
          ? 'This DevDigest workspace has no reviewer agents configured. Create one in the DevDigest UI.'
          : 'Every reviewer agent in this workspace is disabled. Call list_agents with ' +
              'include_disabled: true to see them, or enable one in the DevDigest UI.',
      );
    }
    return toolOk({ count: agents.length, agents });
  },
});
