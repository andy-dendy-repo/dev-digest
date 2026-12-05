import * as z from 'zod/v4';
import { McpToolError } from '../api/errors.js';
import { waitForRun } from '../api/wait-for-run.js';
import { renderFindings } from './get-findings.js';
import { guard, PrArg, RepoArg, toolError, type ToolDefinition } from './tool.js';

const Input = z.object({
  repo: RepoArg,
  pr: PrArg,
  agent: z.string().describe('Agent name (or id) exactly as returned by list_agents.'),
  wait_seconds: z
    .number()
    .int()
    .min(10)
    .max(900)
    .default(120)
    .describe('How long to wait before handing back the run_id. The review continues either way.'),
});

/**
 * The only tool that writes — and the only one that spends money.
 *
 * `destructiveHint: false` is set explicitly because the protocol defaults it
 * to `true` as soon as `readOnlyHint` is false; left alone, a host would ask
 * the user to confirm every review. `openWorldHint: true` is honest: the run
 * reaches GitHub and an LLM provider.
 */
export const runAgentOnPr: ToolDefinition<typeof Input> = guard({
  name: 'run_agent_on_pr',
  config: {
    title: 'Review a pull request with a DevDigest agent',
    description:
      'Review a pull request with one DevDigest reviewer agent and return its findings. Starts ' +
      'the run, waits for it to finish, then returns the verdict and findings in one call — you ' +
      'do not need to poll. Costs money: this makes billed LLM calls, so run it only when the ' +
      'user asks for a review, and do not re-run the same agent on an unchanged pull request. ' +
      'Identify the pull request by repository full name and number (repo: "acme/payments-api", ' +
      'pr: 482) and the agent by a name from list_agents. A review usually takes 30-120 s. If it ' +
      'is still running when wait_seconds expires (120 s by default) you get the run_id back — ' +
      'call get_findings with it instead of starting another run. The review keeps going; ' +
      'nothing is lost and nothing is charged twice.',
    inputSchema: Input,
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: true,
    },
  },
  run: async (args, deps) => {
    const agent = await deps.resolver.agent(args.agent);
    if (!agent.enabled) {
      throw new McpToolError(
        `The agent "${agent.name}" is disabled and cannot run. Enable it in the DevDigest UI, or ` +
          'call list_agents to pick one that is enabled.',
      );
    }
    const { prId } = await deps.resolver.pull(args.repo, args.pr);

    const started = await deps.client.startReview(prId, agent.id);
    const target = started.runs[0];
    if (!target) {
      throw new McpToolError(
        `DevDigest accepted the request but started no run for "${agent.name}" on ${args.repo}#${args.pr}. ` +
          'Check the DevDigest UI — the agent may have been disabled between listing and running.',
      );
    }

    const waited = await waitForRun(deps.client, {
      prId,
      runId: target.run_id,
      timeoutMs: args.wait_seconds * 1_000,
      stallMs: deps.stallMs,
    });

    if (waited.outcome === 'timeout') {
      return toolError(
        `The review is still running after ${args.wait_seconds}s — it has NOT failed. ` +
          `run_id: ${target.run_id}. Call get_findings with that run_id in a minute; do not start ` +
          'another run, it would charge for the same work twice.',
      );
    }

    const status = waited.run?.status;
    if (status !== 'done') {
      return toolError(
        `The review ended as "${status ?? 'unknown'}"${waited.run?.error ? `: ${waited.run.error}` : ''}. ` +
          `No findings were produced (run_id ${target.run_id}). Check the DevDigest UI for the run trace.`,
      );
    }

    const review = await deps.client.reviewForRun(target.run_id);
    return renderFindings({
      review,
      runId: target.run_id,
      // Concise always: an agent that wants the full rationale asks
      // get_findings for it, which is the tool that owns that choice.
      verbosity: 'concise',
      max: 20,
      maxChars: deps.maxChars,
      extra: {
        repo: args.repo,
        pr: args.pr,
        status: 'done',
        cost_usd: waited.run?.cost_usd ?? null,
        duration_ms: waited.run?.duration_ms ?? null,
      },
    });
  },
});
