import * as z from 'zod/v4';
import { capText, renderBlastRadius, withUntrustedNotice } from '../format.js';
import { guard, PrArg, RepoArg, toolOk, type ToolDefinition } from './tool.js';

const Input = z.object({
  repo: RepoArg,
  pr: PrArg,
});

/**
 * The impact map of a pull request: `GET /pulls/:id/blast`, unchanged.
 *
 * The server does all the work — it reads the repo-intel index built at clone
 * time (symbols, resolved references, file rank, per-file endpoint/cron facts)
 * and groups callers under the changed symbol they reach. This tool computes
 * nothing: it resolves `owner/name` + PR number to the PR id, calls the route,
 * and returns the body as structured content, so the agent sees exactly what
 * the Overview tab's Blast radius block shows.
 *
 * Symbol names, paths and endpoint literals come from the repository's code,
 * which a pull request author controls, so the text carries the untrusted notice.
 */
export const getBlastRadius: ToolDefinition<typeof Input> = guard({
  name: 'get_blast_radius',
  config: {
    title: 'Impact map for a pull request',
    description:
      'Show what else in the repository a pull request can break: the symbols declared in its ' +
      'changed files, the callers of each symbol as file:line, and the HTTP endpoints and cron ' +
      'jobs those callers sit behind. Call it before reviewing or changing a pull request, or ' +
      'when asked what a change affects. Reads the prebuilt code index — no model call, nothing ' +
      'billed. `degraded: true` means the index is incomplete and the map may miss callers; ' +
      '`reason` says why.',
    inputSchema: Input,
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  run: async ({ repo, pr }, { client, resolver, maxChars }) => {
    const { prId } = await resolver.pull(repo, pr);
    const blast = await client.blastForPull(prId);
    const text = capText(
      withUntrustedNotice(renderBlastRadius(repo, pr, blast)),
      maxChars,
      'The structured content carries the full map.',
    );
    return toolOk({ repo, pr, ...blast }, text);
  },
});
