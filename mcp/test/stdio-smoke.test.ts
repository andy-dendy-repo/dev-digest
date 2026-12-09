import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { agents } from './helpers/fixtures.js';

/**
 * The one test that exercises the process boundary.
 *
 * Everything else drives the tools in-process, which cannot catch the failure
 * that actually breaks an MCP server in the field: a stray byte on stdout.
 * stdout is the JSON-RPC channel, so a banner from the launcher or a forgotten
 * `console.log` puts an unparseable line in front of the stream and the client
 * dies with an error that points nowhere near the cause. Here the real server
 * is spawned the way `.mcp.json` spawns it, with a `node:http` stub standing in
 * for the DevDigest API.
 *
 * `node:http` and a child process are fine in this file: the layer check only
 * cruises `src/`.
 */

const PKG_ROOT = fileURLToPath(new URL('../', import.meta.url));

let apiServer: Server;
let apiUrl: string;
let client: Client;
let transport: StdioClientTransport;
const stderr: string[] = [];

beforeAll(async () => {
  apiServer = createServer((req: IncomingMessage, res: ServerResponse) => {
    const body = req.url?.startsWith('/agents') ? agents : [];
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify(body));
  });
  await new Promise<void>((resolve) => apiServer.listen(0, '127.0.0.1', resolve));
  apiUrl = `http://127.0.0.1:${(apiServer.address() as AddressInfo).port}`;

  transport = new StdioClientTransport({
    command: `${PKG_ROOT}node_modules/.bin/tsx`,
    args: ['src/main.ts'],
    cwd: PKG_ROOT,
    env: { ...process.env, DEVDIGEST_API_URL: apiUrl } as Record<string, string>,
    stderr: 'pipe',
  });
  transport.stderr?.on('data', (chunk: Buffer) => stderr.push(chunk.toString()));

  client = new Client({ name: 'devdigest-mcp-test', version: '0.0.0' });
  await client.connect(transport);
}, 60_000);

afterAll(async () => {
  await client?.close().catch(() => {});
  await new Promise<void>((resolve) => apiServer?.close(() => resolve()));
});

describe('the server as a real stdio process', () => {
  it('advertises the five tools in registry order', async () => {
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name)).toEqual([
      'list_agents',
      'run_agent_on_pr',
      'get_findings',
      'get_conventions',
      'get_blast_radius',
    ]);
  });

  it('carries the annotations across the wire, destructiveHint included', async () => {
    const { tools } = await client.listTools();
    const byName = new Map(tools.map((t) => [t.name, t]));
    expect(byName.get('run_agent_on_pr')?.annotations).toMatchObject({
      readOnlyHint: false,
      destructiveHint: false,
      openWorldHint: true,
    });
    expect(byName.get('list_agents')?.annotations).toMatchObject({ readOnlyHint: true });
  });

  it('publishes an input schema a client can validate against', async () => {
    const { tools } = await client.listTools();
    const run = tools.find((t) => t.name === 'run_agent_on_pr');
    expect(Object.keys((run?.inputSchema as { properties?: object }).properties ?? {})).toEqual(
      expect.arrayContaining(['repo', 'pr', 'agent', 'wait_seconds']),
    );
  });

  it('answers a real tool call end to end', async () => {
    const res = await client.callTool({ name: 'list_agents', arguments: {} });
    const text = (res.content as { type: string; text: string }[])[0]!.text;
    expect(res.isError).toBeFalsy();
    expect(text).toContain('Security Reviewer');
    expect(text).not.toContain('SECRET PROMPT');
  });

  it('returns a failing tool call (unknown repo) as an error result rather than crashing the connection', async () => {
    const res = await client.callTool({
      name: 'get_blast_radius',
      arguments: { repo: 'acme/payments-api', pr: 482 },
    });
    expect(res.isError).toBe(true);
    await expect(client.ping()).resolves.toBeDefined();
  });

  it('keeps diagnostics on stderr, leaving stdout as pure protocol', () => {
    // A parse failure on stdout would have broken `connect` above; this asserts
    // the other half — that the banner the server does print went to stderr.
    expect(stderr.join('')).toContain('serving on stdio');
  });
});
