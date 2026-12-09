# M4 — Blast Radius: implementation plan
Spec: [M4-blast-radius.md](M4-blast-radius.md) · Spec status: ready · Affected modules: server, client, mcp (docs via doc-writer)

## Context
On the PR page's **Overview** tab, a **Blast radius** block under the Intent card shows what the PR can break: the symbols declared in its changed files, their callers as `file:line` links, and the endpoints and crons behind those callers. The data comes from one call to the repo-intel facade, with no re-indexing and no LLM. `devdigest-mcp` exposes the same map through `get_blast_radius`.

What already exists (all checked):
- **Facade** `server/src/modules/repo-intel/blast.ts`:
  - The persistent path runs when `enabled` and the index status is `full|partial` (`:33-36`, `:130-131`).
  - Callers are sorted by rank (`:183`), then the **whole** list is sliced to `MAX_CALLERS_PER_SYMBOL` (`:197`). This is the bug: one hot symbol can push every other symbol out.
  - `factsByFile` is keyed by caller file (`:187-193`). This path returns `degraded:false`, including the early return at `:148-150`.
  - The fallback (ripgrep) returns `degraded:true, reason:'no_data'` with rank 0, no `factsByFile` and **no cap at all** (`:38-113`). It already skips the declaring file (`:83`).
  - `getResolvedCallers` has no ORDER BY and gets `rank` from an inner join on `file_rank` (`repository.ts:435-463`).
  - Nothing else consumes `getBlastRadius` (grep).
- **Types** `repo-intel/types.ts`: `DegradedReason` `:27-32`, `IndexState` `:42-50`, `BlastCallerRow` `:63-72` (`viaSymbol` is a name, with no declaring file), `BlastResult` `:74-87`.
  - `getIndexState` builds a degraded `no_data` row with `lastIndexedSha:''` when no row exists (`service.ts:74-90`).
  - A `partial` row is not marked degraded (`repository.ts:147-164`).
  - Constants: `MAX_CALLERS_PER_SYMBOL=20` (`constants.ts:30`), `BFS_DEPTH=2` (`:54`).
- **Contracts.**
  - `ChangedSymbol`, `BlastCaller`, `DownstreamImpact`, `BlastRadius` are at `vendor/shared/contracts/brief.ts:17-44`; `PrHistoryItem`/`PrHistory` at `:65-78`.
  - Pattern for a response alias: `review-api.ts:62-64`.
  - No shared `DegradedReason` exists yet (grep). The barrel `index.ts:18-19` exports both files.
  - Fixtures are tested at `server/test/contracts.test.ts:77-114`.
- **Template module** `smart-diff/`: routes `:15-31`, service `:7-19`, ports `:5-8`. The registry is at `modules/index.ts:13,28-41`, and the comment at `:24-26` reserves "blast".
- **PR files.** Only `PullsService.getDetail` (`pulls/service.ts:116-142`) writes `pr_files` (`replaceDetail` at `:127`); when GitHub is unavailable it falls back to `storedDetail` (`:129-141`).
  - Another module's routes building a `PullsService` has a precedent: `polling/routes.ts:6,20-26`.
  - `PullRecord.repoId` is at `pulls/ports.ts:22-45`. `findPull` is workspace-scoped (`:64-67`).
- **Logging precedent.** A narrow pino-shaped port is injected as `app.log`: `WarnLogger` at `pulls/ports.ts:114-117`, wired at `pulls/routes.ts:27`. `reviews/ports.ts:141-146` (`Logger`) is a second shape.
- **Repo-intel port precedent.** `RepoIntelReadPort = Pick<RepoIntel,…>` (`reviews/ports.ts:138`), with a lazy `repoIntel: () => container.repoIntel` (`reviews/routes.ts:32`).
- **Container.** The facade getter is `container.ts:216-220`; `config.repoIntelEnabled` at `:284`; `github()` throws `ConfigError` when there is no token (`:328-335`).
- **GitHub.**
  - Port `GitHubClient` is at `vendor/shared/adapters.ts:153-183`.
  - `OctokitGitHubClient` uses the `call(withRetry)` + `withTimeout(…, TIMEOUT)` pattern (`adapters/github/octokit.ts:23,36-50`).
  - `MockGitHubOptions`/`MockGitHubClient` are at `adapters/mocks.ts:131-151`.
  - The only `implements GitHubClient` classes are those two (grep). Test fakes cast `as unknown as GitHubClient` or use a `Proxy`, so they survive a new method.
  - Octokit tests stub `fetch` (`test/octokit-adapter.test.ts:18-35`).
- **Server tests.** `buildTestApp` is at `test/helpers/app.ts:42-44`. The `setupPr` fixture and the throwing-GitHub proxy are at `smart-diff.it.test.ts:33-59,88-97`. The facade fake-store pattern is at `repo-intel-facade-degraded.test.ts:21-44`. Seeded #482 has `pr_files` (`db/seed.ts:139`).
- **Client.**
  - `OverviewTab.tsx:13-26` renders `IntentCard`. `IntentCard.tsx:39-104` is the self-fetching card pattern (load error + retry `:61-70`, skeleton `role="status"` `:72-78`).
  - `PrContextValue` is at `pr-context.tsx:8-15` (no `repoId`). It is provided at `PrDetailView.tsx:71`; `OverviewTab` is mounted at `:84`.
  - `useResyncRepoIntel(repoId)` is at `lib/hooks/repo-intel.ts:51-59`.
  - `githubBlobUrl` and `githubPrUrl` are at `lib/github-urls.ts:24-37` and `:16-18`.
  - Key-factory pattern: `lib/hooks/intent.ts:9-24`. Own-root test: `query-keys.test.tsx:117-128`.
  - Segmented toggle pattern: `DiffTab/OrderToggle.tsx:16-27`.
  - `client/messages/en/blast.json` **already exists** (stat/view/callerCount/noDownstream/graph keys, `:1-18`), but `blast` is not in `CLIENT_NAMESPACES` (`src/i18n/client-messages.ts:9`). `client-messages.test.ts:29` uses `blast` as its "not sent" example.
  - `PrProvider value=` literals appear in 7 test sites: `DiffTab.test.tsx:69`, `FindingsPanel.test.tsx:15`, `FindingsTab.test.tsx:31`, `IntentCard.test.tsx:25,59`, `IntentStrip.test.tsx:21`, `ReviewRunAccordion.test.tsx:30`.
  - `PrDetailView.test.tsx:32-59` mocks the hook modules per path.
- **MCP.**
  - The stub is at `mcp/src/tools/get-blast-radius.ts:27-50`, with its test at `mcp/test/get-blast-radius.test.ts:19-48`. `registry.test.ts:5-13` only checks names and order, so it stays green.
  - `stdio-smoke.test.ts:98-105` calls the tool against a stub API that answers `[]`. After the change that is an unknown-repo `isError`, so the test still passes but its name is wrong.
  - Helpers: `toolOk`/`toolError` `tool.ts:53-65`, `Resolver.pull` `resolve.ts:103-107`, `capText`/`withUntrustedNotice` `format.ts:99-117`, contract drift test `api-contract.it.test.ts:65-107`.
  - Text that must change: `mcp/AGENTS.md:55` forbids implementing the tool; `mcp/README.md:5,57`; `specs/M4-devdigest-mcp.md:2,14,70,105-110,265-284,297` (AC 6).

## Decisions
- **New server module `server/src/modules/blast/`** with `constants.ts`, `helpers.ts`, `ports.ts`, `service.ts`, `history.ts` and `routes.ts`. There is no repository and no container getter. Services are built in `routes.ts`, as in `smart-diff/routes.ts:18-21`. Rejected: putting the routes in `repo-intel/` (the facade is tenant-agnostic and has no PR knowledge).
- **Ports** (`blast/ports.ts`):
  - `BlastPullsPort = Pick<PullsPort,'findPull'|'storedDetail'>`.
  - `PullDetailLoader = (workspaceId: string, prId: string) => Promise<Pick<PrDetail,'files'>>`.
  - `BlastRepoIntelPort = Pick<RepoIntel,'getBlastRadius'|'getIndexState'>`, from `../repo-intel/types.js`, passed lazily as `() => BlastRepoIntelPort`.
  - `BlastLogger = { info(obj: unknown, msg?: string): void; warn(obj: unknown, msg?: string): void }`.
  - `HistoryGitHub = Pick<GitHubClient,'listMergedPullsTouching'>`, passed as `() => Promise<HistoryGitHub>`.
- **Ensuring the PR detail.** When `storedDetail(prId).files` is empty, the service calls `loadDetail`. `routes.ts` wires it to a `PullsService` built exactly as in `polling/routes.ts:20-26`: `(ws, id) => pulls.getDetail(ws, id)`. That fetches from GitHub, persists `pr_files`, and falls back to stored rows offline. Rejected: a second GitHub path in blast (it would duplicate `getDetail` and skip `replaceDetail`).
- **Logging `blast.read`.** One `log.info({ event:'blast.read', repoId, files, symbols, callers, endpoints, crons, degraded, reason, source }, 'blast.read')` per request, written by the service through the `BlastLogger` port. `app.log` is injected (precedent `pulls/routes.ts:27`). `source = result.degraded ? 'fallback' : 'index'`. Rejected: `req.log` per call (it widens the service signature for a request id only; noted in Risks).
- **Facade fix (both paths).** A private `capPerSymbol(callers, max)` keeps, per `viaSymbol`, the first `max` callers in rank order. The persistent path sorts by `rank desc, file asc, line asc` first. The fallback gets the same cap, in insertion order. `factsByFile` stays computed for all caller files. Rejected: capping only the persistent path (the fallback would stay unbounded).
- **Mapper `toBlastResponse(result, state, opts)`** in `blast/helpers.ts`, pure:
  - **Groups.** `callers` are grouped by `viaSymbol`. Declaring files are `changedSymbols.filter(s => s.name === viaSymbol).map(s => s.file)`, and a caller in one of them is dropped. Groups left empty are removed.
  - **Callers** map to `{ name: c.symbol, file, line }`, deduped on `file:line:name`, sorted by `rank desc, file, line`.
  - **Group fields.**
    - `rank` = highest caller rank;
    - `truncated` = the raw (pre-drop) count for that `viaSymbol` in `result.callers` is `>= max_callers_per_symbol`;
    - `endpoints_affected` / `crons_affected` = sorted union of `factsByFile[file]` over the kept caller files (`[]` when `factsByFile` is absent).
  - **Group order:** `rank desc`, then caller count desc, then symbol asc.
  - **`changed_symbols`** keep facade order.
  - **Summary.** `summary = blastSummary(counts)` produces the deterministic English `"N changed symbol(s) · C caller(s) · E endpoint(s) · K cron(s)"`. Endpoints and crons are unique across groups.
  - **Degradation** (`resolveDegradation`):
    - `!intelEnabled` → `degraded:true, 'flag_off'`;
    - `result.degraded` → `true`, reason = `state.degradedReason ?? result.reason ?? 'no_data'`;
    - else `state.status==='partial'` → `true, 'index_partial'`;
    - else `false, null`.
  - `indexed_sha = state.lastIndexedSha || null`.
  - `limits = { max_callers_per_symbol: MAX_CALLERS_PER_SYMBOL, bfs_depth: BFS_DEPTH }`, imported from `../repo-intel/constants.js` by the service and passed into the helper.
- **Prior PRs.**
  - New port method `GitHubClient.listMergedPullsTouching(repo, paths, opts?: { excludeNumber?: number; limit?: number }): Promise<MergedPullSummary[]>`. `MergedPullSummary = { number; title; author; mergedAt: string; filesOverlap: string[] }` is defined in `adapters.ts`.
  - The Octokit algorithm:
    1. take the first 5 paths;
    2. for each, run `repos.listCommits({ path, per_page: 10 })` in parallel;
    3. take up to 15 unique shas;
    4. run `repos.listPullRequestsAssociatedWithCommit` for each, in parallel;
    5. keep merged PRs only, drop `excludeNumber`, and aggregate `filesOverlap` per PR;
    6. sort by `merged_at` desc and slice to `limit ?? 5`.
  - Any call failing rejects the whole method.
  - `PrHistoryService` passes paths ordered by `additions+deletions` desc and `limit: PRIOR_PRS_LIMIT (5)`. It maps results to `PrHistoryItem` with `notes:''` and sorted `files_overlap`.
  - `ConfigError` → `history:[]`, `unavailable_reason:'github_unavailable'`. Any other error → `'github_error'`, logged with `warn`. No files → `[]` with `null`.
  - Rejected: putting the caps in the service (they are GitHub-API-shaped).
- **`flag_off`.** The route passes `intelEnabled: container.config.repoIntelEnabled` to `BlastService`, because the facade reports `no_data` for a disabled flag.
- **Client card** `_components/BlastRadiusCard/`, self-fetching like `IntentCard`. It reads `prId`, `repoId`, `repoFullName` and `headSha` from `usePrContext`.
  - Children:
    - `_components/BlastTree/` — a row per downstream group: a `<button aria-expanded>`; `useState(index===0)` in the row;
    - `_components/BlastGraph/` — pure SVG, layout in `BlastGraph/helpers.ts`;
    - `_components/PriorPrs/` — a collapsible block; the query is enabled only while open;
    - `_components/DegradedNotice/` — a `Badge` with the reason + a Resync `Button`.
  - The view toggle (`div role="group"` + 2 `Chip`s) is local state; Tree is the default.
  - **Caller link sha:** `data.indexed_sha ?? headSha`. With no repo name or no sha, the location renders as plain text.
  - **Graph edges.** symbol → caller is solid. symbol → endpoint/cron is dashed, with a legend entry "reached through this symbol's callers", because the contract has endpoints per group, not per caller. Rejected: adding per-caller facts to the contract (the spec fixes the contract).
  - Graph layout: three columns (symbols | callers | endpoints+crons), capped at 8 symbols and 6 callers per symbol, with a "+N" node for the rest. It is deterministic and has no dependency.
  - Changed symbols with no callers show as one muted line, "N changed symbol(s) without callers".
- **Resync.** `useResyncRepoIntel(repoId).mutate(undefined, { onSuccess })` switches the notice to "Resync started…" with a Refresh button (`refetch` of the blast query). Rejected: polling the index state until the sha moves (more machinery than the P3 asks for).
- **`repoId` in `PrContextValue`** is a required `repoId: string`. `PrDetailView` passes its `repoId` prop. The 7 test literals are updated. Rejected: an optional field (it would hide a missing provider value).
- **MCP output.** `structuredContent = { repo, pr, ...response }`. The text is a compact rendering (`renderBlastRadius` in `mcp/src/format.ts`), prefixed with `withUntrustedNotice` because symbol names, paths and endpoint strings come from PR-authored code, and capped with `capText`.

## Constraints
- Not a monorepo: `server/` and `client/` use pnpm; `reviewer-core/`, `e2e/` and `mcp/` use npm. reviewer-core is untouched.
- `@devdigest/shared` is edited only in `server/src/vendor/shared`, then synced from the repo root with `rsync -a --delete server/src/vendor/shared/ client/src/vendor/shared/`. The client only `import type`s from it (client INSIGHTS 2026-11-27).
- No migration, no new dependency, no `server/package.json` change.
- Onion layers:
  - `blast/{service,history,helpers,ports}.ts` import only `@devdigest/shared` types, `../pulls/ports.js`, `../repo-intel/{types,constants}.js` and `../../platform/errors.js`. They never import `db/`, adapters, repositories, `container` or Fastify (rules `core-no-infra`, `core-no-container`).
  - `routes.ts` imports `../pulls/service.js` (polling precedent), never a foreign barrel or repository (`no-foreign-barrel`, `no-foreign-repository`).
- DB tests are `*.it.test.ts` and need Docker. Run them with `TESTCONTAINERS_RYUK_DISABLED=true`.
- Client tiers: `vendor ← lib ← components ← app`. Nesting stays ≤ 2 levels of `_components/` (frontend-ui-architecture §1.4).
- `mcp/` is an HTTP client only: zod 4 schemas in `src/contracts.ts`, `fetch` only in `src/api/client.ts` (mcp/AGENTS.md Conventions).
- e2e: no new button name may contain "Agent runs", "Files changed", "Show 2 findings", "Skills", "Create skill", "Cancel", "Boilerplate" or "Original order", because `--name` is a substring match (e2e INSIGHTS 2026-11-28).

**Gates** (referenced by the steps):
- **S** (cwd `server`), all of:
  - `pnpm typecheck`
  - `pnpm exec tsc --noEmit -p tsconfig.test.json`
  - `pnpm exec vitest run --exclude '**/*.it.test.ts'`
  - the layer check `pnpm exec depcruise src ../reviewer-core/src --config ../.claude/skills/onion-architecture/assets/depcruise.cjs --ignore-known ../.claude/skills/onion-architecture/assets/known-violations.json` exits 0
- **S-IT** (cwd `server`, Docker): `TESTCONTAINERS_RYUK_DISABLED=true pnpm exec vitest run .it.test`.
- **M** (repo root): `diff -r server/src/vendor/shared client/src/vendor/shared` prints nothing.
- **C** (cwd `client`): `pnpm typecheck` · `pnpm lint` · `pnpm test`. If a dev API runs on :3001, use `NEXT_PUBLIC_API_BASE=http://localhost:1 pnpm test` (client INSIGHTS 2026-12-01).
- **X** (cwd `mcp`): `npm run typecheck` · `npm test` · `npm run layercheck`. Add `npm run test:it` with `./scripts/dev.sh` running.

## Insights applied
- **server 2026-11-27 (serializer drops unknown keys)** → both routes use `schema.response {200: …}`, and every field the UI or MCP reads is in the contract.
- **server 2026-12-05 (`pr_files` only after `GET /pulls/:id`)** → the `PullDetailLoader` port, and an IT case on a PR with no stored files.
- **server 2026-11-28 (partial-cast `overrides.repoIntel`)** → the IT test injects `{ getBlastRadius, getIndexState } as unknown as RepoIntel` and asserts the call arguments.
- **server 2026-12-01 (malformed params → 422)** → the route test asserts 422 for `not-a-uuid`.
- **server 2026-12-03 (fixture violates response schema → 500)** → fake facade results and mock GitHub data pass `BlastRadiusResponse.parse` / `PrHistoryResponse.parse` in the tests.
- **server 2026-12-05 (type the mock as the port before overriding)** → `const gh: GitHubClient = new MockGitHubClient(...)` when a test overrides `listMergedPullsTouching`.
- **server 2026-11-26 (`tsconfig.test.json`)** and **2026-11-27 (Ryuk)** → gates S and S-IT.
- **server 2026-11-21 (file rank is PageRank only)** → `rank` is labelled as importance; ties fall back to caller count.
- **client 2026-11-27 (runtime shared import breaks Next)** → `import type` only. The reason → message-key map is a client constant.
- **client 2026-11-27 (sibling query keys)** → `blastKeys.radius(prId)` = `["blast","radius",id]` and `blastKeys.history(prId)` = `["blast","history",id]`, checked in `query-keys.test.tsx`.
- **client 2026-11-27 (`renderWithProviders`, `vi.mock` per hook module)**, **(clickable rows hold sibling buttons)**, **(`set-state-in-effect` lint)** → tests mock `@/lib/hooks/blast` and `@/lib/hooks/repo-intel`; tree rows use a real `<button aria-expanded>`; no effects.
- **client 2026-11-27 (supersedes: one namespace)** → `client-messages.test.ts` guards that `blast` is in `CLIENT_NAMESPACES`.
- **client 2026-11-28 (next-intl `relativeTime` needs `now`)** → `merged_at` renders with `format.dateTime(…, { dateStyle: "medium" })`, not `relativeTime`.
- **client 2026-11-26 (mutations toast globally)** → Resync shows no inline error; failures toast once.
- **mcp 2026-12-03 (narrow schema is the leak-proofing; stub throws on unknown route; untrusted notice)** → `ApiBlastRadius` declares only the rendered fields; tests route every call; the text carries `UNTRUSTED_NOTICE`.
- **root 2026-11-21 (shared drift)** → gate M after Steps 1 and 5.
- **root 2026-11-29 (worktrees lack `node_modules`)** → test-writer and plan-verifier run in the main checkout.
- **root 2026-11-27 (blocked `gh pr create` cancels the call)** → never chain it.

## Skills check
| Skill | Files | Rules that shape the steps | Exceptions |
|---|---|---|---|
| onion-architecture | `server/src/modules/blast/*`, `repo-intel/blast.ts`, `adapters/github/octokit.ts`, `adapters/mocks.ts`, `vendor/shared/adapters.ts`, `modules/index.ts`, `server/test/blast-*.ts` | inside-out (contract → port → use case → adapter → route); new external call = port in `adapters.ts` + Octokit impl + mock; ports in `blast/ports.ts` use domain types; route parse → service → return; layer check exits 0 | services built in `routes.ts` with no container getter (smart-diff/polling precedent) |
| zod | `vendor/shared/contracts/review-api.ts`, `blast/routes.ts` | `.extend` for composition; `z.enum` for `DegradedReason`; `.nullable()` for `reason`/`indexed_sha`/`unavailable_reason`; `IdParams` uuid; `z.infer` types | — |
| typescript-expert | server + client src | `Record<DegradedReason, MessageKey>` for exhaustiveness; no `any`; explicit return types on exported helpers; `Pick` ports | — |
| fastify-best-practices | `blast/routes.ts`, `modules/index.ts` | `withTypeProvider<ZodTypeProvider>()`; `schema.params` + `schema.response`; errors via `NotFoundError` → envelope; keep `:id` param name (server INSIGHTS 2026-12-03) | — |
| drizzle-orm-patterns | none (no repository change) | — | — |
| postgresql-table-design | none (no schema or migration) | — | — |
| frontend-ui-architecture | all `client/src/**` changes | queries in `lib/hooks/blast.ts` with key factory + `queryOptions`; route-private UI in `pulls/[number]/_components/BlastRadiusCard/`; pure logic in `helpers.ts` + tests; strings in `messages/en/blast.json` (units too); CSS vars only; one-line named `index.ts` | — |
| react-best-practices | `BlastRadiusCard/**/*.tsx`, `lib/hooks/blast.ts` | derive counts and layout during render; no `renderX()`; stable keys (`symbol`, `file:line:name`, PR number); `count > 0 &&`; `aria-label` on SVG / icon buttons | inline style objects in `styles.ts` (house convention), not Tailwind; view and expand state are local, not URL params (view-only) |
| next-best-practices | `client/src/app/**` (card, OverviewTab, PrDetailView, pr-context) | `'use client'` on interactive leaves; no route or server code | — |
| react-testing-library | `BlastRadiusCard/**/*.test.tsx`, `helpers.test.ts`, `PrDetailView.test.tsx`, `query-keys.test.tsx`, `client-messages.test.ts` | 1–3 flow tests per component; role/text queries; `user` from `renderWithProviders`; mock hooks at the module boundary | — |

`mcp/**` is not in skill-map. mcp/AGENTS.md rules apply to Step 13.

## PR slicing
Single PR on branch `feat/m4-blast-radius` (already checked out), Steps 1–14 in order. The steps are grouped so the slices could also land in sequence: (a) Steps 1–2 · (b) Steps 3–7 · (c) Steps 8–12 · (d) Step 13 · (e) Step 14. Every step leaves its module type-checking. Commit and PR are main-session or human actions, after `pr-self-review`.

## Steps
### Step 1. Response contracts (module: server → client copy)
- Files: modify `server/src/vendor/shared/contracts/review-api.ts` (imports `:1-3`; append after `:64`) and `server/test/contracts.test.ts:77-114`; sync the client copy with rsync.
- Change: add `DegradedReason`, `BlastDownstream`, `BlastRadiusResponse` and `PrHistoryResponse` exactly as in the spec's Contracts block, built by `.extend` of `DownstreamImpact`/`BlastRadius`/`PrHistory` imported from `./brief.js`. Export the `z.infer` types. `brief.ts` is unchanged.
- Skills: zod, typescript-expert, onion-architecture.
- Tests: `BlastRadiusResponse.parse` accepts a full fixture (one group with `rank`, `truncated`, `limits`, `indexed_sha:null`, `reason:'index_partial'`) and rejects `reason:'bogus'`; `PrHistoryResponse.parse` accepts `unavailable_reason: null` and a string.
- Done when:
  - `client/src/vendor/shared/contracts/review-api.ts` changed only through rsync;
  - the contract tests above pass;
  - `PrBrief` in `brief.ts` is unchanged;
  - gates S and M pass, and `pnpm typecheck` passes in `client`.

### Step 2. Per-symbol caller cap in the facade (module: server) [TDD]
- Files: modify `server/src/modules/repo-intel/blast.ts:183,197` and the fallback `:70-113`; create `server/test/repo-intel-blast-cap.test.ts`.
- Change: a private `capPerSymbol(callers, max)`. The persistent path sorts `rank desc, file asc, line asc`, then caps per `viaSymbol`. The fallback caps per `viaSymbol` in insertion order. No signature change.
- Skills: onion-architecture, typescript-expert.
- Tests (written first; `BlastRadiusQuery` over a fake `RepoIntelStore` as in `repo-intel-facade-degraded.test.ts:21-44`):
  - **persistent:** symbol A has 25 callers at rank 0.9, symbol B has 3 at rank 0.1. Expect 20 A callers, the highest ranks, in rank order, plus all 3 B callers. This is red on the old code, where B is gone.
  - **fallback:** `codeIndex.references` returns 25 refs for one symbol. Expect 20.
  - The existing `repo-intel-facade-degraded.test.ts` stays green.
- Done when:
  - the new test was red before the change and is green now;
  - `MAX_CALLERS_PER_SYMBOL` is still read only from `./constants.js`;
  - gate S passes.

### Step 3. Mapper helpers (module: server) [TDD]
- Files: create `server/src/modules/blast/{constants.ts,helpers.ts}` and `server/test/blast-helpers.test.ts`.
- Change:
  - `constants.ts`: `PRIOR_PRS_LIMIT = 5`.
  - `helpers.ts` exports these pure functions (rules in Decisions):
    - `groupDownstream(result, maxCallersPerSymbol): BlastDownstream[]`;
    - `blastSummary(counts): string`;
    - `resolveDegradation(result, state, intelEnabled): { degraded; reason }`;
    - `toBlastResponse(result, state, { limits, intelEnabled }): BlastRadiusResponse`.
  - Imports: `import type` from `@devdigest/shared` and `../repo-intel/types.js` only.
- Skills: onion-architecture, typescript-expert, zod (`*schema*`/shared types).
- Tests (first, table-driven):
  - grouping by `viaSymbol`;
  - a declaring-file caller is dropped, and a group left empty disappears;
  - two changed files declaring the same name share one group and both files are excluded;
  - endpoints and crons are a sorted union over kept caller files, and `[]` without `factsByFile`;
  - group order rank → count → name, and fallback ties (rank 0) order by count;
  - `truncated` is true exactly at 20 raw callers;
  - the summary string for 0/1/many (singular and plural);
  - degradation table: flag off, fallback with a degraded state reason, fallback without a state reason, partial, full;
  - `indexed_sha` is `''` → `null`;
  - `BlastRadiusResponse.parse(toBlastResponse(…))` succeeds.
- Done when: the tables were red first and are green now; no import outside the allowed set; gate S passes.

### Step 4. Ports + `BlastService` (module: server) [TDD]
- Files: create `server/src/modules/blast/{ports.ts,service.ts}` and `server/test/blast-service.test.ts`.
- Change:
  - `ports.ts`: the types in Decisions plus `BlastServiceDeps { pulls; loadDetail; repoIntel: () => BlastRepoIntelPort; log: BlastLogger; intelEnabled: boolean }`.
  - `service.ts`: `forPull(workspaceId, prId): Promise<BlastRadiusResponse>`:
    1. `findPull` returning null → `NotFoundError('Pull request not found')`;
    2. changed files = deduped paths of `storedDetail.files`, or of `loadDetail(...)` when those are empty;
    3. `Promise.all([getBlastRadius(pull.repoId, files), getIndexState(pull.repoId)])`, each called exactly once;
    4. `toBlastResponse` with limits from `../repo-intel/constants.js`;
    5. one `log.info` named `blast.read`.
- Skills: onion-architecture, typescript-expert.
- Tests (first, in-memory fakes):
  - a foreign PR → `NotFoundError`, and the facade is not called;
  - stored files → `loadDetail` is not called and `getBlastRadius` gets those paths once;
  - no stored files → `loadDetail` is called once and its paths are used;
  - the log fake gets exactly one `info` with `event:'blast.read'`, `source:'index'`, counts and `degraded:false`;
  - a fallback result logs `source:'fallback'`.
- Done when: those pass; `service.ts`/`ports.ts` import no `db/`, adapter, repository, container or Fastify module; gate S passes.

### Step 5. `GitHubClient.listMergedPullsTouching` (module: server → client copy) [TDD]
- Files:
  - modify `server/src/vendor/shared/adapters.ts:153-183` (method + `MergedPullSummary` + `ListMergedPullsOptions`);
  - modify `server/src/adapters/github/octokit.ts` (new method and module constants `HISTORY_MAX_PATHS=5`, `HISTORY_COMMITS_PER_PATH=10`, `HISTORY_MAX_SHAS=15`);
  - modify `server/src/adapters/mocks.ts:131-151` (`mergedPulls?: MergedPullSummary[]` option, `historyCalls` record, filtering per the port contract);
  - modify `server/test/octokit-adapter.test.ts`;
  - rsync the client copy.
- Change: the algorithm in Decisions. Each Octokit call goes through `this.call(() => withTimeout(…, TIMEOUT))`.
- Skills: onion-architecture, typescript-expert.
- Tests (first, stub `fetch`, `octokit-adapter.test.ts:18-35`):
  - 7 paths → exactly 5 `/commits?path=` requests;
  - more than 15 unique shas → 15 `/commits/:sha/pulls` requests;
  - unmerged PRs and `excludeNumber` are dropped;
  - a PR reached from two paths has both in `filesOverlap`;
  - the result is sorted by `mergedAt` desc and limited;
  - a 404 on one commit rejects with `ExternalServiceError`.
- Done when:
  - those pass;
  - `grep -r "implements GitHubClient" server/src` still lists only the Octokit and mock classes, and both compile;
  - gates S and M pass, and `pnpm typecheck` passes in `client`.

### Step 6. `PrHistoryService` (module: server) [TDD]
- Files: create `server/src/modules/blast/history.ts` and `server/test/blast-history-service.test.ts`; extend `blast/ports.ts` (`HistoryServiceDeps { pulls; loadDetail; github: () => Promise<HistoryGitHub>; log }`).
- Change: `forPull(workspaceId, prId): Promise<PrHistoryResponse>`:
  - 404 as in Step 4;
  - files from stored rows, else from the loader, sorted by `additions+deletions` desc;
  - calls the port with `{ excludeNumber: pull.number, limit: PRIOR_PRS_LIMIT }`;
  - maps results to `PrHistoryItem` (`notes:''`);
  - `ConfigError` → `'github_unavailable'`, any other error → `'github_error'` plus `log.warn`; neither throws.
- Skills: onion-architecture, typescript-expert.
- Tests (first):
  - happy-path mapping, and `PrHistoryResponse.parse` passes;
  - churn order of the paths passed;
  - the current PR number is passed as `excludeNumber`;
  - the no-token and the throwing GitHub cases (status 200 shape, `history: []`);
  - no files → no GitHub call.
- Done when: those pass; `history.ts` imports only allowed modules; gate S passes.

### Step 7. Routes, registry, README (module: server)
- Files:
  - create `server/src/modules/blast/routes.ts` and `server/test/blast.it.test.ts`;
  - modify `server/src/modules/index.ts:13,28-41` (import + `blast` entry; drop "blast" from the comment at `:24-26`);
  - modify `server/README.md:64-89` (mermaid node `blast["blast<br/>/pulls/:id/blast · /pulls/:id/history (GET)"]` under "Repo intelligence").
- Change:
  - `GET /pulls/:id/blast` with `{ params: IdParams, response: { 200: BlastRadiusResponse } }`.
  - `GET /pulls/:id/history` with `{ params: IdParams, response: { 200: PrHistoryResponse } }`.
  - Handlers: `getContext` → `service.forPull(workspaceId, req.params.id)`.
  - Wiring: a `PullsService` as in `polling/routes.ts:20-26`, `loadDetail: (ws, id) => pulls.getDetail(ws, id)`, `repoIntel: () => container.repoIntel`, `github: () => container.github()`, `log: app.log`, `intelEnabled: container.config.repoIntelEnabled`.
- Skills: fastify-best-practices, zod, onion-architecture, typescript-expert.
- Tests (IT, `buildTestApp`, fresh repo/PR like `smart-diff.it.test.ts:33-59`, `overrides.repoIntel` partial cast that records calls, `MockLLMProvider`s):
  - **stored files:** 200; `BlastRadiusResponse.parse` passes; the facade got the stored paths once; a throwing GitHub proxy was never hit; every LLM mock has `calls.length === 0`.
  - **no `pr_files`:** with `MockGitHubClient` detail, the facade gets `['src/config.ts']` and `pr_files` now holds that row.
  - **degradation:** a partial index state gives `degraded:true, reason:'index_partial'`.
  - **errors:** foreign workspace → 404, random uuid → 404, `not-a-uuid` → 422.
  - **history:** with `MockGitHubClient({ mergedPulls })` → 200 with items. A GitHub whose `listMergedPullsTouching` throws → 200 with `history:[]` and `unavailable_reason:'github_error'`.
- Done when:
  - those pass;
  - `routes.ts` imports no `db/`, adapters or repository;
  - the README map lists both routes;
  - gates S and S-IT pass.
- Human action: the live AC check. Import a PR on the dev-digest repo that changes `server/src/modules/reviews/helpers.ts`, then confirm at least 2 callers and at least 1 endpoint in the response and a `blast.read … source:"index"` line in the API log.

### Step 8. Data hooks (module: client)
- Files: create `client/src/lib/hooks/blast.ts`; modify `client/src/lib/hooks/query-keys.test.tsx`.
- Change:
  - `blastKeys = { all: ["blast"], radius: (prId) => [...all,"radius",prId], history: (prId) => [...all,"history",prId] }`.
  - `prBlastOptions` (`api.get<BlastRadiusResponse>`) and `prHistoryOptions` (`staleTime: 5 * 60_000`).
  - `usePrBlast(prId)` (`enabled: !!prId`) and `usePrHistory(prId, open)` (`enabled: !!prId && open`).
  - `import type` only.
- Skills: frontend-ui-architecture, react-best-practices, typescript-expert, react-testing-library.
- Tests: in `query-keys.test.tsx`, invalidating `pullKeys.all`, `runKeys.all`, `reviewKeys.all` and `repoIntelKeys.all` leaves both blast keys alone; invalidating `blastKeys.all` hits both, and `radius` vs `history` are siblings.
- Done when: those pass; gate C passes.

### Step 9. i18n namespace, messages, `repoId` in PR context (module: client)
- Files:
  - modify `client/src/i18n/client-messages.ts:9` (add `"blast"`) and `client-messages.test.ts:29` (use `brief` as the not-sent example);
  - modify `client/messages/en/blast.json`;
  - modify `pr-context.tsx:8-15` (`repoId: string`) and `PrDetailView.tsx:71` (`repoId`);
  - update the 7 `PrProvider` literals listed in Context.
- Change, in `blast.json`:
  - keep `stat.*`, `view.tree`/`view.graph` (values "Tree"/"Graph"), `noDownstream` and `graph.*`;
  - `callerCount` becomes ICU plural;
  - add `title`, `summaryAria`, `view.label`, `callersTruncated` ("Top {max} callers shown"), `noCallers` (plural), `endpoints`, `crons`, `loadFailed`, `retry`;
  - add `degraded.{badge,resync,resyncStarted,refresh,reason.{flag_off,index_failed,index_partial,repo_too_large,no_data}}`;
  - add `graph.legend.{symbol,caller,endpoint,cron,viaCallers}` and `graph.more`;
  - add `history.{title,empty,unavailable.{github_unavailable,github_error,other},filesOverlap,merged}`.
- Skills: frontend-ui-architecture, typescript-expert, react-testing-library.
- Tests: `client-messages.test.ts` passes (blast is now client-side); all existing PR-page tests still pass with `repoId` added.
- Done when: no button label in `blast.json` contains a substring listed under Constraints (e2e); gate C passes.

### Step 10. Card helpers + graph layout (module: client) [TDD]
- Files: create `BlastRadiusCard/{helpers.ts,helpers.test.ts,constants.ts}` and `BlastRadiusCard/_components/BlastGraph/{helpers.ts,helpers.test.ts}` under `client/src/app/repos/[repoId]/pulls/[number]/_components/`.
- Change:
  - `blastCounts(data) → { symbols, callers, endpoints, crons }`, with unique endpoints and crons;
  - `symbolsWithoutCallers(data)`;
  - `declaringFiles(data, symbol)`;
  - `callerHref(repoFullName, sha, caller) → string | null` (built on `githubBlobUrl`);
  - `linkSha(data, headSha)`;
  - `constants.ts`: `DEGRADED_REASON_KEY: Record<DegradedReason, string>` and `HISTORY_REASON_KEY`;
  - `layoutGraph(downstream, { maxSymbols: 8, maxCallers: 6 }) → { nodes: { id, kind, label, x, y }[]; edges: { from, to, dashed }[]; width; height }`. It is deterministic, dedupes caller nodes by `file:name`, adds "+N" overflow nodes, and puts endpoint and cron nodes in column 3.
- Skills: frontend-ui-architecture, typescript-expert, react-testing-library.
- Tests (first):
  - counts dedupe endpoints across groups;
  - the href uses `indexed_sha`, falls back to `headSha`, and is `null` with no repo or sha;
  - the layout has one node per unique caller, dashed symbol→endpoint edges, overflow nodes past the caps, and identical output for identical input.
- Done when: the tests were red first and are green now; no unit text is built in helpers; gate C passes.

### Step 11. `BlastRadiusCard` and its parts (module: client)
- Files: create under `…/_components/BlastRadiusCard/`:
  - `BlastRadiusCard.tsx`, `index.ts`, `styles.ts`, `ViewToggle.tsx`, `BlastRadiusCard.test.tsx`;
  - `_components/BlastTree/{BlastTree.tsx,index.ts,styles.ts}`;
  - `_components/BlastGraph/{BlastGraph.tsx,index.ts}`;
  - `_components/PriorPrs/{PriorPrs.tsx,index.ts,PriorPrs.test.tsx}`;
  - `_components/DegradedNotice/{DegradedNotice.tsx,index.ts}`.
- Change:
  - **Card** (`<section aria-label={t("title")}>`, `SectionLabel icon="Workflow"`):
    - loading → skeleton with `role="status"`;
    - load error without data → `role="alert"` + Retry (`refetch`);
    - otherwise: the summary row (4 stats from `blastCounts`), then `DegradedNotice` when `degraded`, then either the no-callers text (`noDownstream` with the `changed_symbols` count) or the `ViewToggle` + Tree/Graph, then `PriorPrs`.
  - **Tree:** each group is a row with a `<button aria-expanded>` holding the symbol, its declaring file and the caller count, plus `callersTruncated` when `truncated`. Callers are `MonoLink href` `file:line` (new tab) + the enclosing name. Then endpoint `Badge`s, then cron `Badge`s in a separate labelled row. A muted `noCallers` line follows the groups.
  - **Graph:** `<svg role="img" aria-label={t("graph.ariaLabel")}>` from `layoutGraph`, colours from CSS vars only, plus a legend.
  - **DegradedNotice:** the reason badge + Resync (`useResyncRepoIntel(repoId)`), then `resyncStarted` + Refresh.
  - **PriorPrs:** a `<button aria-expanded>` header. While open it shows a list (`githubPrUrl` link, author, `format.dateTime`, overlap count), an empty text, or the unavailable reason.
- Skills: frontend-ui-architecture, react-best-practices, next-best-practices, react-testing-library, typescript-expert.
- Tests (RTL, `renderWithProviders` + `PrProvider`, `vi.mock("@/lib/hooks/blast")` and `vi.mock("@/lib/hooks/repo-intel")`):
  1. **Full flow:**
     - the summary shows the 4 counts;
     - the first symbol is expanded and its caller link has `href` `https://github.com/acme/api/blob/<indexed_sha>/<file>#L<line>` and `target="_blank"`;
     - the endpoint and cron chips are in separate rows;
     - collapsing the row hides the callers;
     - Graph sets `aria-pressed` and renders the `img` with its legend.
  2. **No callers and degraded:**
     - the `noDownstream` text shows and there is no tree;
     - the badge shows the `no_data` reason;
     - Resync calls the mutation, then the "started" text appears;
     - with `reason: null` and `degraded: false` there is no badge.
  3. **Error:** the alert + Retry calls `refetch`.
  4. **PriorPrs:** `usePrHistory` is called with `open=false` until the header is clicked; then the items render; `unavailable_reason` shows its message.
- Done when:
  - those pass;
  - no `useEffect` was added;
  - no hex colours;
  - every string comes from `blast.json`;
  - gate C passes.
- Human action: a visual check of the tree, graph and degraded badge in both themes.

### Step 12. Mount on the Overview tab (module: client)
- Files: modify `OverviewTab/OverviewTab.tsx:16-17` (`<BlastRadiusCard />` after `IntentCard`) and `PrDetailView/PrDetailView.test.tsx:38-42` (add `vi.mock("@/lib/hooks/blast", …)` and `vi.mock("@/lib/hooks/repo-intel", …)`).
- Skills: frontend-ui-architecture, react-best-practices, next-best-practices, react-testing-library.
- Tests: the existing "shows the PR with its description" test also finds the region named "Blast radius" on the overview tab, and the region is absent on `tab=findings`.
- Done when: those pass; gate C passes.

### Step 13. MCP `get_blast_radius` (module: mcp)
- Executor: **main session**. `mcp/` and `specs/` are outside the implementer's declared scope (`.claude/agents/implementer.md:3`).
- Files:
  - modify `mcp/src/contracts.ts` (`ApiBlastRadius`, zod 4, narrow and tolerant: `reason`/`indexed_sha` nullish strings), `mcp/src/api/client.ts:51-69` (`blastForPull(prId)` → `GET /pulls/:id/blast`) and `mcp/src/format.ts` (`renderBlastRadius`);
  - rewrite `mcp/src/tools/get-blast-radius.ts` and `mcp/test/get-blast-radius.test.ts`;
  - add a fixture in `mcp/test/helpers/fixtures.ts`;
  - modify `mcp/test/api-contract.it.test.ts:65-107` (`GET /pulls/:id/blast` parses as `ApiBlastRadius`) and `mcp/test/stdio-smoke.test.ts:98-105` (rename to an unknown-repo error result);
  - remove `mcp/AGENTS.md:55`;
  - update `mcp/README.md:5,57`;
  - in `specs/M4-devdigest-mcp.md`: status `:2`, `:14`, `:70`, the route note `:105-110` (superseded by `GET /pulls/:id/blast`), §5 `:265-284` and AC 6 `:297`.
- Change:
  - **Handler:** `resolver.pull(repo, pr)` → `client.blastForPull(prId)` → `toolOk({ repo, pr, ...body }, capText(withUntrustedNotice(renderBlastRadius(body)), maxChars, …))`.
  - **Title:** "Impact map for a pull request".
  - **Description** (> 80 chars): when to call it (before editing or reviewing a PR, to see which callers, endpoints and crons the change reaches); that it reads the stored index, makes no model call and costs nothing; that `degraded` means an incomplete index.
  - **Annotations** are unchanged (`readOnlyHint:true`, `destructiveHint:false`).
  - **Text:** the summary, one block per symbol with its callers as `file:line name` plus endpoints and crons, and a degraded line naming Resync in the UI.
- Tests:
  - stub routes; the happy path returns `structuredContent` equal to `{repo, pr, ...fixture}`;
  - the text has the notice and `file:line`;
  - unknown repo → `isError` listing the imported repos;
  - unknown PR (404) → `isError` naming the next step;
  - degraded → the text mentions resync;
  - the input schema cases are kept;
  - `registry.test.ts` passes unchanged.
- Done when:
  - no test asserts "not implemented";
  - `grep -ri "not implemented" mcp/src mcp/README.md` is empty;
  - gate X passes;
  - `npm run test:it` passes against `./scripts/dev.sh`.
- Human action: confirm who executes this step. If the implementer does it, the user must widen its scope to `mcp/` for this step.

### Step 14. Docs (module: docs, by doc-writer after plan-verifier)
- Files:
  - create `docs/blast-radius.md`: facade → mapper → routes → card/MCP; degradation table; caps; the prior-PRs algorithm; a Mermaid diagram;
  - create `docs/adr/0004-blast-radius-grouping.md`: grouping by `viaSymbol`, declaring-file drop, `truncated` before the drop, dashed graph edges; with the rejected alternatives;
  - update `docs/README.md` (index) and `server/src/modules/repo-intel/README.md:73` (consumer = `blast` module, per-symbol cap).
- Done when: every route, file and constant named in the docs exists in the code, and the ADR records the decision and the rejected alternative.

## Verification
1. Repo root: `diff -r server/src/vendor/shared client/src/vendor/shared` prints nothing.
2. Server (cwd `server`):
   - `pnpm typecheck`
   - `pnpm exec tsc --noEmit -p tsconfig.test.json`
   - `pnpm exec vitest run --exclude '**/*.it.test.ts'`
   - the layer check (gate S)
   - `TESTCONTAINERS_RYUK_DISABLED=true pnpm exec vitest run .it.test`
3. Client (cwd `client`): `pnpm typecheck` · `pnpm lint` · `pnpm test`.
4. MCP (cwd `mcp`): `npm run typecheck` · `npm test` · `npm run layercheck` · `npm run test:it` (live stack).
5. e2e regression, because the Overview tab now mounts a new query on every PR page (cwd `e2e`): `npm run typecheck` · `npm run e2e:hermetic`. Expect 12/12 unchanged.

## Out of scope / for reviewers
- Out of scope:
  - the spec's "Out" list (re-indexing on request, LLM summary or notes, depth > 1, the PR Brief card);
  - a new e2e flow for the block;
  - polling the index state after Resync;
  - per-caller endpoint attribution;
  - server-side caching of prior PRs.
- Architecture review hotspots (architecture-reviewer):
  - the new `GitHubClient` method in `vendor/shared/adapters.ts` (both copies);
  - `blast/routes.ts` building a `PullsService` (cross-module service use, polling precedent);
  - `PullDetailLoader` as a function port;
  - `blast/*` importing `../repo-intel/{types,constants}.js` and `../pulls/ports.js`;
  - the services built in routes with no container getter;
  - a GET that may write `pr_files` (through `getDetail`);
  - the facade behaviour change (cap per symbol, on both paths);
  - the required `repoId` in `PrContextValue`;
  - MCP's zod-4 copy of `BlastRadiusResponse`.
- Security review hotspots:
  - workspace scoping of both routes via `findPull(workspaceId, …)` (IDOR; foreign-workspace test);
  - uuid params;
  - `/history` fans out to ~20 GitHub calls per request (rate limit, token use; only the global 120/min limit applies);
  - GitHub error text is not echoed (reason codes only);
  - repository-derived strings (symbol names, paths, endpoint literals) are rendered as text and used in `githubBlobUrl` (encoded by `encPath`); MCP labels them untrusted;
  - no LLM call and no GitHub call when `pr_files` exist (asserted).

## Risks & open questions
- **`truncated` is computed before the declaring-file drop.** A group can show 19 callers and still be marked truncated. This is acceptable and pinned by a test.
- **Callers come from the default-branch index, not the PR head.** Line links use `indexed_sha`, so they are exact for the index. If the PR also edits a caller file, the link shows pre-PR lines (spec Notes).
- **Fallback path:** endpoints are not attributed (`factsByFile` is absent), so the counts show 0 endpoints under a degraded badge. The flat `impactedEndpoints` is not in the contract.
- **Same-name symbols in two changed files merge into one group** (the facade keys callers by name only).
- **The `blast.read` log uses `app.log`**, so the line has no request id. Switch to a per-call logger if a reviewer wants correlation.
- **The seeded `acme/payments-api` has no clone**, so its PRs show the `no_data` badge (the intended demo). The AC "≥2 callers, ≥1 endpoint" needs a live import of dev-digest (Step 7 Human action).
- **Prior PRs** cost about 20 GitHub requests on first open (then a 5-min client `staleTime`). Each path's history goes back only 10 commits.
- **Human actions:**
  - record the demo video (tree, graph, degraded badge + Resync, prior PRs, the MCP call);
  - open the PR from `feat/m4-blast-radius`. Its description must describe the implementation, link the video and say which subagent did what (planner, test-writer, implementer, plan-verifier, architecture-reviewer, doc-writer, main session for MCP);
  - run `pr-self-review` before `gh pr create`, and never chain `gh pr create` with other commands.

## Wrap-up
- Docs (doc-writer): `docs/blast-radius.md`, `docs/adr/0004-blast-radius-grouping.md`, and updates to `docs/README.md` and `server/src/modules/repo-intel/README.md` (Step 14).
- `/engineering-insights wrap-up` (main session; server, client and mcp INSIGHTS) · spec Status → done · `specs/M4-devdigest-mcp.md` status updated (Step 13).

## Deviations (recorded after implementation)
- **Prior PRs lookup** (Step 5/6): `ListMergedPullsOptions.before` (the viewed PR's `opened_at`) → Octokit
  `listCommits({ until })`, and PRs merged at/after it are dropped. `historyPaths()` queries modified files
  (deletions > 0) before pure additions, each by churn. Found live on PR #51: its own commits filled the
  15-sha cap and were then excluded, and its largest files were new (no history) → empty block.
- **PriorPrs** takes `prId` / `repoFullName` as props from the card (architecture review V1) instead of
  reading the route context through a deep relative import; its tests live in `BlastRadiusCard.test.tsx`.
- **`blast.json` `stat.*`** are ICU plurals ("2 symbols", "1 cron"); the Tree/Graph toggle is hidden when
  no symbol has callers; `PrHistoryService` 404s when the PR's repo row is missing (owner/name needed).
- **Per-symbol cap test** feeds callers in reverse rank order so it pins the facade's sort (plan-verifier).
