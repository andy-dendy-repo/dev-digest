/**
 * Layer check for the MCP package (`npm run layercheck`).
 *
 * The server's own check (`.claude/skills/onion-architecture/assets/depcruise.cjs`)
 * seeds its graph from `server/src` and `reviewer-core/src` only, so nothing here
 * is ever scanned by it. This config is what keeps the package honest instead.
 *
 * The invariants, in order of how much they would hurt to lose:
 *   1. this package talks to DevDigest over HTTP, never by importing its source;
 *   2. tools are pure translation — the transport lives in exactly one module;
 *   3. `main.ts` is the composition root, so nothing may import it.
 *
 * Blind spot, same as the server config: dependency-cruiser sees *imports*.
 * The global `fetch` is not an import, so rule 2 is backed by a grep test in
 * `test/no-direct-fetch.test.ts`. Do not delete one and keep the other.
 */
module.exports = {
  forbidden: [
    {
      name: 'no-server-import',
      comment:
        'The MCP package is an HTTP client of the DevDigest API. Importing server source (or @devdigest/*) would recreate the coupling the HTTP boundary exists to prevent — and drag zod 3 into a zod 4 package.',
      severity: 'error',
      from: { path: '^src/' },
      to: { path: '^\\.\\.\\/|^@devdigest/' },
    },
    {
      name: 'tools-no-io',
      comment:
        'A tool translates a schema into an API call and back. Node I/O belongs in src/api/ (or main.ts).',
      severity: 'error',
      from: { path: '^src/tools/' },
      to: {
        path: '^(node:)?(fs|fs/promises|child_process|net|http|https|http2|dns|tls|os|worker_threads)$',
      },
    },
    {
      name: 'tools-no-transport-pkg',
      comment: 'HTTP transport belongs to src/api/client.ts, not to a tool.',
      severity: 'error',
      from: { path: '^src/tools/' },
      to: { path: 'node_modules/(undici|node-fetch|eventsource|axios|got)/' },
    },
    {
      name: 'api-no-tools',
      comment:
        'The transport layer must not reach back up into the tools; dependencies point inward only.',
      severity: 'error',
      from: { path: '^src/api/' },
      to: { path: '^src/tools/' },
    },
    {
      name: 'nothing-imports-main',
      comment: 'main.ts is the composition root: it reads env and builds things, nothing imports it.',
      severity: 'error',
      from: { path: '^src/', pathNot: '^src/main\\.ts$' },
      to: { path: '^src/main\\.ts$' },
    },
    {
      name: 'resolvable',
      comment:
        'An unresolved import makes every path-based rule above silently pass. Run this only with node_modules installed.',
      severity: 'error',
      from: {},
      to: { couldNotResolve: true },
    },
    {
      name: 'no-circular',
      severity: 'warn',
      from: { path: '^src/' },
      to: { circular: true },
    },
  ],
  options: {
    doNotFollow: { path: 'node_modules' },
    preserveSymlinks: true,
    tsPreCompilationDeps: true,
    tsConfig: { fileName: 'tsconfig.json' },
    exclude: { path: '\\.test\\.ts$' },
    // The SDK ships subpath exports (`@modelcontextprotocol/server/stdio`).
    // Without these, resolution fails and the `resolvable` rule fires — which
    // would be a real error about a fake problem.
    enhancedResolveOptions: {
      exportsFields: ['exports'],
      conditionNames: ['import', 'node', 'default', 'types'],
      mainFields: ['module', 'main', 'types'],
    },
  },
};
