import type * as z from 'zod/v4';
import { getBlastRadius } from './get-blast-radius.js';
import { getConventions } from './get-conventions.js';
import { getFindings } from './get-findings.js';
import { listAgents } from './list-agents.js';
import { runAgentOnPr } from './run-agent-on-pr.js';
import type { ToolDefinition } from './tool.js';

/**
 * The five tools, in the order `tools/list` reports them.
 *
 * The order is fixed rather than incidental: protocol revision 2026-07-28 asks
 * servers to return tools deterministically so clients can cache the list and
 * keep prompt-cache hits. It also reads as the workflow it is — find an agent,
 * run one, read what it found.
 */
// `ToolDefinition<z.ZodType>` rather than `any`: each tool has its own input
// schema, but name, config and annotations stay checked — so a tool that
// dropped `destructiveHint: false` would not silently type-check.
export const TOOLS: readonly ToolDefinition<z.ZodType>[] = [
  listAgents,
  runAgentOnPr,
  getFindings,
  getConventions,
  getBlastRadius,
] as const;
