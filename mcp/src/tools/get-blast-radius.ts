import * as z from 'zod/v4';
import { guard, PrArg, RepoArg, toolError, type ToolDefinition } from './tool.js';

const Input = z.object({
  repo: RepoArg,
  pr: PrArg,
});

/**
 * Registered, documented, and deliberately not implemented — this is the M4
 * exercise (see `specs/M4-devdigest-mcp.md`).
 *
 * The input schema is final, so the exercise is the handler and the server
 * route behind it, not contract design. Two pieces are missing:
 *   1. a server route over `RepoIntelService.getBlastRadius(repoId, files)`,
 *      which exists in `server/src/modules/repo-intel/blast.ts` and has zero
 *      consumers today;
 *   2. the mapping from its `BlastResult` (a plain TS interface) to the shape
 *      described in the spec — note the Zod `BlastRadius` in
 *      `contracts/brief.ts` is a *different*, snake_case shape that nothing
 *      produces, so that route needs a new shared contract.
 *
 * It stays in `tools/list` rather than being hidden behind a flag so the
 * contract is visible; NOT IMPLEMENTED leads the description so an agent
 * usually reads it there and never spends a call.
 */
export const getBlastRadius: ToolDefinition<typeof Input> = guard({
  name: 'get_blast_radius',
  config: {
    title: 'Impact map for a pull request (not implemented)',
    description:
      'NOT IMPLEMENTED — every call returns an error. Reserved for the impact map of a pull ' +
      'request: which symbols it changes, which callers and HTTP endpoints those reach, and how ' +
      'far the change ripples. Do not call it; for review results use get_findings.',
    inputSchema: Input,
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  run: async () =>
    toolError(
      'get_blast_radius is not implemented yet — this is the DevDigest M4 exercise. ' +
        'Implement mcp/src/tools/get-blast-radius.ts against a new GET /repos/:id/blast-radius ' +
        'route over RepoIntelService.getBlastRadius (see specs/M4-devdigest-mcp.md). ' +
        'For review results use get_findings instead.',
    ),
});
