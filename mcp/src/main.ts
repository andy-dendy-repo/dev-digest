import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { loadConfig, type McpConfig } from './config.js';
import { createServerFromConfig, SERVER_NAME, SERVER_VERSION } from './server.js';

/**
 * Composition root: read the environment, build the server, serve it on stdio.
 *
 * stdout is the protocol channel. One stray `console.log` — or a banner from
 * whatever launched this process — puts a line in front of the JSON-RPC stream
 * that no client can parse, and the connection dies with a message that points
 * nowhere near the cause. Everything diagnostic goes to stderr, which the host
 * keeps out of the channel and shows in its server log.
 */

function readConfig(): McpConfig {
  try {
    return loadConfig();
  } catch (err) {
    console.error(`[${SERVER_NAME}] ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }
}

const config = readConfig();

console.error(
  `[${SERVER_NAME} ${SERVER_VERSION}] serving on stdio; DevDigest API at ${config.apiUrl}`,
);

// The API is deliberately NOT probed here: a server that refuses to start
// because the dev stack is down would make every session depend on it. Tools
// fail individually instead, with a message naming ./scripts/dev.sh.
const handle = serveStdio(() => createServerFromConfig(config), {
  onerror: (err: Error) => console.error(`[${SERVER_NAME}] transport error: ${err.message}`),
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    void handle.close();
  });
}
