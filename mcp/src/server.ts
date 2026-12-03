import { McpServer } from '@modelcontextprotocol/server';
import { ApiClient } from './api/client.js';
import type { McpConfig } from './config.js';
import { Resolver } from './resolve.js';
import { TOOLS } from './tools/registry.js';
import type { ToolDeps } from './tools/tool.js';

export const SERVER_NAME = 'devdigest';
export const SERVER_VERSION = '0.1.0';

/**
 * Build the MCP server: one `McpServer` with the five tools registered in
 * registry order. Takes its dependencies rather than reading the environment,
 * so tests can hand it a client pointed at a stub API.
 */
export function createServer(deps: ToolDeps): McpServer {
  const server = new McpServer({
    name: SERVER_NAME,
    version: SERVER_VERSION,
    title: 'DevDigest',
    description:
      'Local AI pull-request review: configured reviewer agents, their findings, and the ' +
      'conventions extracted from a repository.',
  });

  for (const tool of TOOLS) {
    server.registerTool(tool.name, tool.config, (args) => tool.run(args, deps));
  }
  return server;
}

/** The usual case: build everything from config. */
export function createServerFromConfig(config: McpConfig): McpServer {
  const client = new ApiClient(config.apiUrl, config.requestTimeoutMs);
  return createServer({
    client,
    resolver: new Resolver(client),
    maxChars: config.maxChars,
    stallMs: config.stallMs,
  });
}
