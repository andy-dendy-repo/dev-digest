import * as z from 'zod/v4';
import type { ApiClient } from '../api/client.js';
import { McpToolError } from '../api/errors.js';
import type { Resolver } from '../resolve.js';

/**
 * What a tool is in this package: a name, the config `registerTool` wants, and
 * a handler that gets the deps it needs instead of reaching for them.
 *
 * SDK v2 surfaces tool failures as *results* with `isError: true`, not as
 * thrown exceptions — there is nothing for a client to catch. `guard()` below
 * therefore converts any `McpToolError` into that shape centrally, so no
 * individual tool has to remember, and an unexpected error still cannot leak a
 * stack trace into an agent's context.
 */

export interface ToolDeps {
  client: ApiClient;
  resolver: Resolver;
  /** Upper bound on a tool's own output; see `format.capText`. */
  maxChars: number;
  /** How long the run wait tolerates a silent event stream. */
  stallMs: number;
}

/**
 * Declared as a type alias, not an interface, on purpose: an interface gets no
 * implicit index signature, so it is not assignable to the SDK's
 * `CallToolResult` and the registry would need an `any` to compile.
 */
export type ToolResult = {
  content: { type: 'text'; text: string }[];
  structuredContent?: unknown;
  isError?: boolean;
};

export interface ToolDefinition<Input extends z.ZodType> {
  name: string;
  config: {
    title: string;
    description: string;
    inputSchema: Input;
    annotations: {
      readOnlyHint?: boolean;
      destructiveHint?: boolean;
      idempotentHint?: boolean;
      openWorldHint?: boolean;
    };
  };
  run(args: z.infer<Input>, deps: ToolDeps): Promise<ToolResult>;
}

export function toolError(message: string): ToolResult {
  return { content: [{ type: 'text', text: message }], isError: true };
}

/** Success: the JSON an agent reads, plus the same data as `structuredContent`. */
export function toolOk(data: object, text?: string): ToolResult {
  return {
    // `?? 'null'`: JSON.stringify returns undefined for values it cannot
    // serialise, and `text` is typed string.
    content: [{ type: 'text', text: text ?? JSON.stringify(data, null, 2) ?? 'null' }],
    structuredContent: data,
  };
}

/** Wrap a handler so every failure arrives as a readable `isError` result. */
export function guard<Input extends z.ZodType>(
  definition: ToolDefinition<Input>,
): ToolDefinition<Input> {
  return {
    ...definition,
    run: async (args, deps) => {
      try {
        return await definition.run(args, deps);
      } catch (err) {
        if (err instanceof McpToolError) return toolError(err.message);
        // Anything else is a bug here, not a usable instruction. Say so plainly
        // rather than handing the model a stack trace to reason about.
        const detail = err instanceof Error ? err.message : String(err);
        return toolError(
          `The ${definition.name} tool failed unexpectedly: ${detail}. This is a DevDigest MCP bug; ` +
            'report it rather than retrying.',
        );
      }
    },
  };
}

/** Shared input fragments, so the five tools describe the same things the same way. */
export const RepoArg = z
  .string()
  .regex(/^[^/\s]+\/[^/\s]+$/, 'Expected "owner/name", e.g. "acme/payments-api"')
  .describe('Repository full name as DevDigest shows it, "owner/name".');

export const PrArg = z
  .number()
  .int()
  .positive()
  .describe('Pull request number as shown on GitHub, e.g. 482. Not a uuid.');
