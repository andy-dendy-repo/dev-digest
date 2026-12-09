# INSIGHTS — mcp

Non-obvious lessons for this module, read before non-trivial work here.
**Append-only:** add entries at the end of a section; never rewrite or delete (corrections → `Supersedes "<title>" (<date>): …`).
Entry format: `- **YYYY-MM-DD — <title>.** <Do/avoid X> when <context>, because <why>. (\`path\`)`
Record with `/engineering-insights` (capture · wrap-up · review). Rules belong in `AGENTS.md`, design in `docs/`.

## What Works
<!-- Approaches and solutions that proved themselves. -->
- **2026-12-03 — Stub the global `fetch` to drive every tool through its real path.** `ApiClient` is the only module doing HTTP, so `vi.stubGlobal('fetch', …)` with a small route table exercises schema parsing, status mapping and error text with no server and no DB; make the stub *throw* on an unknown route, because a 404 would be mistaken for the behaviour under test. (`mcp/test/helpers/stub-api.ts`)
- **2026-12-03 — Wait for a run over SSE, then confirm the status over REST.** `GET /runs/:id/events` is the only route exempt from the API's 120/min limit, so following it costs ~3 counted requests per review instead of 40–60; the stream has no terminal event, so the status must still come from `GET /pulls/:id/runs` afterwards. (`mcp/src/api/wait-for-run.ts`)

## What Doesn't Work
<!-- Dead ends and antipatterns — always with WHY. Most-skipped, most valuable. -->
- **2026-12-03 — `EventSource` is wrong for the run stream.** It reconnects after the server closes the response and `runBus` keeps its buffer forever (`server/src/platform/sse.ts`), so it replays in a loop; read the body with raw `fetch` + a reader instead. (`mcp/src/api/wait-for-run.ts`)
- **2026-12-03 — Don't drop dependency-cruiser's `resolvable` rule to silence an unresolved import.** An unresolved import makes every path-based rule silently pass, so the layer check would keep exiting 0 while checking nothing; teach the resolver instead (see Tool & Library Notes). (`mcp/.dependency-cruiser.cjs`)

## Codebase Patterns
<!-- Non-default conventions and architecture decisions. -->
- **2026-12-03 — The narrow response schema is the leak-proofing, not the projection.** `GET /agents` returns each agent's full `system_prompt`, but `ApiAgent` does not declare the field, so zod strips it before any tool sees it; a mutation test adding `system_prompt` to the projection changed nothing until it was also added to the schema. Keep the schemas narrow. (`mcp/src/contracts.ts`)
- **2026-12-03 — This package owns a second, partial copy of the API contracts, in zod 4.** The MCP SDK requires zod 4 while the repo's contracts are zod 3.25, so aliasing `@devdigest/shared` would type-check zod-3 schemas under zod 4; the drift that buys is caught by `mcp/test/api-contract.it.test.ts` against a live API. (`mcp/src/contracts.ts`, `mcp/tsconfig.json`)

- **2026-12-03 — An `any` at the SDK boundary hides more than it types.** `TOOLS: { config: any; run: any }[]` erased `annotations`, so a tool that dropped `destructiveHint: false` (which `AGENTS.md` forbids) would have type-checked; it was also masking that `ToolResult` as an `interface` is not assignable to the SDK's `CallToolResult` (interfaces get no implicit index signature). Type the array `readonly ToolDefinition<z.ZodType>[]`, declare `run` as a method (bivariant), and make `ToolResult` a type alias. (`mcp/src/tools/registry.ts`, `mcp/src/tools/tool.ts`)
- **2026-12-03 — A loopback allowlist is only as good as `redirect`.** `fetch` follows 3xx by default, so a redirect from the local API would have carried the client off-machine past the check in `config.ts`; pass `redirect: 'error'`. (`mcp/src/api/client.ts`)
- **2026-12-03 — Findings and conventions leave DevDigest as untrusted text.** `reviewer-core` fences this class of text on the way *into* a model; the same text travels out through these tools into whatever agent called them, so `renderFindings` and `get_conventions` prefix it with `UNTRUSTED_NOTICE`. The tool cannot stop the text being read, so it labels it. (`mcp/src/format.ts`)

## Tool & Library Notes
<!-- Dependency quirks, with library + version. -->
- **2026-12-03 — dependency-cruiser 17 ignores `exports` subpaths by default.** `@modelcontextprotocol/server/stdio` resolves for `tsc` and Node but reports `error resolvable`; add `options.enhancedResolveOptions` with `exportsFields: ['exports']`, `conditionNames: ['import','node','default','types']` and `mainFields: ['module','main','types']`. (`mcp/.dependency-cruiser.cjs`)
- **2026-12-03 — `RequestInfo` is not a global type under `lib: ES2022` + `@types/node` 22.** `RequestInit` resolves but `RequestInfo` does not; type a `fetch` stub's first parameter as `Parameters<typeof fetch>[0]`. (`mcp/test/helpers/stub-api.ts`)

## Recurring Errors & Fixes
<!-- Exact error message → fix. -->
- **2026-12-03 — A client dies right after connecting, with a JSON parse error naming no file.** Something printed to stdout: stdout is the JSON-RPC channel. `npm run start` prints a banner, which is why `.mcp.json` uses `npm --prefix mcp run --silent start`; in the server itself only `console.error` is allowed. (`.mcp.json`, `mcp/src/main.ts`)


## Session Notes
<!-- ### YYYY-MM-DD — <task>, then 2–4 lines. -->
### 2026-12-03 — M4 devdigest-mcp (new package)
New top-level npm package: stdio MCP server on SDK v2 (spec 2026-07-28) with five tools, an HTTP client of the API on :3001 — no server imports, no DB. Its own dependency-cruiser config plus `no-direct-fetch.test.ts` keep `fetch` inside `src/api/client.ts`. 130 hermetic tests incl. a real spawned process; `api-contract.it.test.ts` self-skips without a live stack.
`get_blast_radius` is a registered stub with final schemas — the exercise.
### 2026-12-05 — M4 Blast Radius: `get_blast_radius` implemented
Supersedes "`get_blast_radius` is a registered stub" (2026-12-03): the tool resolves `repo`/`pr` → `GET /pulls/:id/blast` and returns the body unchanged as `structuredContent` plus a compact text (`renderBlastRadius` in `format.ts`) behind the untrusted notice. `ApiBlastRadius` added to `contracts.ts` and the live contract test.

## Open Questions
<!-- Unresolved or unverified items. -->
- **2026-12-03 — Does Claude Code's tool search defer HTTP-transport MCP tools as well as stdio ones?** stdio was chosen partly on a report that it does not (issue #40314); unverified here, and it is the main reason this server is not an HTTP one.
- **2026-12-03 — Should `mcp.yml` run `npm run test:it`?** It needs the whole stack (Postgres + API + seed), so contract drift is currently only caught on a local run.
