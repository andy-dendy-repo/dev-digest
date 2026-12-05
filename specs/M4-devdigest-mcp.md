# M4 — `devdigest-mcp`
**Status:** implemented (`mcp/`); `get_blast_radius` implemented in [M4-blast-radius](M4-blast-radius.md)
**Affected modules:** new `mcp/` · server · docs · CI

## Goal
A local stdio MCP server that lets the user's Claude Code use DevDigest from inside a coding
session: see which reviewer agents are configured, run one on a pull request and get the findings
back in a single call, and read the conventions already extracted from a repository.

Today those live only in the web UI on :3000. An agent in the editor re-derives house rules from
the code instead of reading the conventions M2 extracted, and never sees findings the user has
already paid for.

`get_blast_radius` shipped as a registered stub with its final schema; it is now implemented by
[M4-blast-radius](M4-blast-radius.md) over `GET /pulls/:id/blast`.

The server is also a worked example of MCP tool design — workflow-shaped tools, concise output,
actionable errors — so its contracts are part of the spec, not an implementation detail.

## Scope

### In

1. **A standalone `mcp/` package**, npm, ESM, modelled on `reviewer-core/`. It is an **HTTP
   client of the Fastify API** on `http://127.0.0.1:3001`. It imports nothing from `server/src/**`
   and never touches the database.

   Base URL from `DEVDIGEST_API_URL` (default `http://127.0.0.1:3001`), validated against an
   allowlist of `127.0.0.1` / `localhost`.

   Internal layering, enforced by the package's own `.dependency-cruiser.cjs`:

   | File | Role | May import |
   |---|---|---|
   | `src/main.ts` | composition root: env, `ApiClient`, tool registration, `serveStdio` | everything |
   | `src/server.ts` | `McpServer` factory; fixed `tools/list` order | tools, api |
   | `src/tools/*.ts` | driving adapter: schema ⇄ API call ⇄ concise output | `api/client.ts`, `contracts.ts`, `format.ts` |
   | `src/api/client.ts` | the only module containing `fetch` | `contracts.ts` |
   | `src/contracts.ts` | the package's own zod-4 response schemas | `zod` only |
   | `src/format.ts` | projection, truncation, human-readable identifiers | — |

   `no-server-import` makes the boundary a check, not a convention. dependency-cruiser cannot see
   the global `fetch`, so `test/no-direct-fetch.test.ts` greps `src/tools/` for `fetch(` and
   `new Request(`.

2. **MCP SDK v2** (`@modelcontextprotocol/server@^2.4.0`, protocol 2026-07-28), stdio transport,
   zod 4 schemas. stdio is chosen over HTTP because Claude Code's tool search defers stdio tool
   definitions and does not defer HTTP ones — an HTTP server would spend its whole tool list on
   every session start.

3. **The package owns its response schemas.** `mcp/src/contracts.ts` describes only the fields the
   five tools surface and `safeParse`s every API response at the boundary. `@devdigest/shared` is
   **not** aliased into `mcp/tsconfig.json`: the SDK requires zod 4 and the shared contracts are
   written against zod 3.25, so aliasing them would type-check zod-3 schemas under zod 4.

   Cost: a second, deliberately partial description of the API contract, which can drift.
   Mitigation: tolerant parsing (unknown keys ignored, server-nullable fields `.nullish()`), a
   drift-specific error message, and `test/api-contract.it.test.ts` running every schema against a
   live API.

4. **Five tools** — contracts below. `run_agent_on_pr` is the only write tool.

5. **Two new API routes**, both reusing existing shared contracts.

### Out
- HTTP / remote MCP transport; OAuth; multi-workspace or multi-user operation.
- Any write tool other than `run_agent_on_pr`. In particular `POST /repos/:id/conventions/extract`
  is **not** exposed: it is billed and rate-limited to 5/min.
- Agent CRUD, prompt editing, finding accept/dismiss.
- Implementing `get_blast_radius` and its server route — done later in [M4-blast-radius](M4-blast-radius.md).
- A `mcp/` copy of `@devdigest/shared`.
- e2e coverage: `e2e/run.ts` passes every step to the `agent-browser` binary, so non-browser flows
  are not expressible.

## API additions

### `GET /runs/:id/review` → `ReviewRecord`
Findings of **one** run. 404 when the run has no review (failed or cancelled) or belongs to another
workspace.

Needed because `POST /pulls/:id/review` returns `reviews: []` and the only existing read,
`GET /pulls/:id/reviews`, returns every review of every agent of every historical run for the PR —
300 KB–1 MB on a large PR with four agents.

`ports.ts` → `repository/review.repo.ts` → `service.ts` (scoped via the existing
`assertRunInWorkspace`) → `routes.ts`. Reuses `toReviewRecord` / `toFindingRecord`. No new contract.

### `GET /repos/:id/pulls/:number` → `PrMeta`
Cheap repo + PR number → PR lookup, backed by the existing unique index `pr_repo_number_uq`. No
migration.

Needed because `GET /repos/:id/pulls` is not a lookup: `PullsService.listForRepo` builds a GitHub
client, lists PRs, upserts them all, backfills detail for up to 10 and computes rollups.

`ports.ts` (`findByNumber`) → `repository.ts` → `service.ts` → `routes.ts`. The params schema lives
in `pulls/domain.ts`, not `vendor/shared`, so no contract sync is needed.

**The path parameter must stay `:id`.** find-my-way throws at boot if the same position already
carries a differently-named parameter, and `/repos/:id/pulls` exists.

### Not added
`owner/name` → repo uuid. `GET /repos` already returns `full_name`; the MCP matches client-side.

### Future (the exercise) — superseded
Implemented by [M4-blast-radius](M4-blast-radius.md) as `GET /pulls/:id/blast` →
`BlastRadiusResponse` (new contract in `contracts/review-api.ts`, extending `BlastRadius`), instead
of the `GET /repos/:id/blast-radius?pr=` sketched here.

## Tool contracts

Registration order is fixed — `list_agents`, `run_agent_on_pr`, `get_findings`, `get_conventions`,
`get_blast_radius` — because protocol 2026-07-28 asks for a deterministic `tools/list` so clients
can cache.

Rules every tool obeys:

- **Complete result.** A tool is a workflow, not an endpoint wrapper. `run_agent_on_pr` waits and
  returns findings; the agent never has to chain start → poll → read.
- **Short schema.** Flat arguments, no nested objects, no uuids on input. Every optional parameter
  has a default, so a minimal call is two or three fields.
- **Concise output.** Responses are projected at the boundary; four of the five tools have one
  output shape and it is the short one. `GET /agents` returns the full `system_prompt` (~5 KB per
  agent, ~20 KB for the four seeded) and it never reaches the output. Every list takes `limit` and
  reports `truncated`, and the truncation text names the next call.

  Only **`get_findings`** takes `verbosity`. It is the one tool whose job is sometimes to hand over
  everything — full rationale, finding ids, confidence. Elsewhere a second mode would be a knob with
  no reader: `run_agent_on_pr` returns concise findings, and the agent escalates to `get_findings`
  with the `run_id` when it needs the detail.
- **Useful error.** Never a bare `404`. Unknown agent → the available names; unknown repo → the
  known ones; API down → `run ./scripts/dev.sh`. Returned as `{isError: true}`, never thrown — SDK
  v2 surfaces tool errors as results.

### `Finding` (shared by two tools)

```ts
{
  severity: 'CRITICAL' | 'WARNING' | 'SUGGESTION',
  category: 'bug' | 'security' | 'perf' | 'style' | 'test',
  title: string,
  location: string,          // "src/app.ts:42-48", not {file, start_line, end_line}
  rationale: string,         // concise: truncated to 400 chars with a marker
  suggestion: string | null,
  // `get_findings` with verbosity: 'detailed' only:
  id?: string, confidence?: number, scope?: string,
}
```

`location` is one readable string for the same reason uuids are kept out of output: the agent can
open `src/app.ts:42` directly. The three optional fields are produced only by `get_findings` in
`detailed` mode; `run_agent_on_pr` never emits them.

### 1. `list_agents`
**title:** List reviewer agents
**annotations:** `readOnlyHint: true, idempotentHint: true, openWorldHint: false`

> List the reviewer agents configured in this DevDigest workspace. Call this before
> `run_agent_on_pr` to get a valid agent name — names are workspace-specific and not guessable.
> Returns each agent's name, what it reviews, and its model. Reads local state only: no model call,
> no cost.

**Input:** `{ include_disabled?: boolean = false }`

**Output:** `{ count, agents: [{ name, id, description, model, enabled, skills }] }`.
`system_prompt` is never returned, and neither are `provider`, `strategy` or `ci_fail_on` — nothing
in an editor session acts on them.

`id` is always returned despite the no-uuids-in-output rule: agent names carry no uniqueness
constraint, so `run_agent_on_pr` accepts a name **or** an id, and an ambiguous name is only
resolvable if the ids were visible.

### 2. `run_agent_on_pr`
**title:** Review a pull request with a DevDigest agent
**annotations:** `readOnlyHint: false, destructiveHint: false, idempotentHint: false,
openWorldHint: true`

`destructiveHint` must be set explicitly: it defaults to `true` once `readOnlyHint` is `false`, and
a host would then confirm every review.

> Review a pull request with one DevDigest reviewer agent and return its findings. Starts the run,
> waits for it to finish, then returns the verdict and findings in one call — you do not need to
> poll. **Costs money:** this makes billed LLM calls, so run it only when the user asks for a
> review, and do not re-run the same agent on an unchanged pull request. Identify the pull request
> by repository full name and number (`repo: "acme/payments-api"`, `pr: 482`) and the agent by a
> name from `list_agents`. A review usually takes 30–120 s. If it is still running when
> `wait_seconds` expires (120 s by default) you get the `run_id` back — call `get_findings` with it
> instead of starting another run. The review keeps going; nothing is lost and nothing is charged
> twice.

**Input:** `{ repo: "owner/name", pr: int > 0, agent: string (name or id),
wait_seconds?: int 10..900 = 120 }`

The default is 120 s, not the full review budget: if the host abandons the tool call first, a longer
wait buys nothing, and the `run_id` path through `get_findings` is the designed way to finish. A
caller who knows the review is slow can raise it to 900.

**Output:** `{ run_id, status, agent, repo, pr, verdict, summary, findings_count, findings[],
truncated, cost_usd, duration_ms }`

**Waiting.** `POST /pulls/:id/review` is fire-and-forget. The tool then:

1. opens `GET /runs/:id/events` with plain `fetch` (not `EventSource`: the run bus keeps its buffer
   forever, so `EventSource`'s auto-reconnect would replay in a loop) and reads to EOF or deadline.
   That route is the only one exempt from the 120/min rate limit;
2. on EOF makes **one** `GET /pulls/:id/runs` and reads `status` for its `run_id` — treating it
   defensively, since the contract types it `z.string().nullable()`;
3. `done` → `GET /runs/:id/review`. `failed`/`cancelled` → `isError` with the run's `error`. Still
   `running` (API restarted, or a cancel completed the bus ahead of the executor) → poll every 3 s
   to the deadline;
4. deadline reached → `isError` carrying `run_id` and naming `get_findings`.

That is ~3 counted requests per review instead of 40–60, so an open web UI — which polls every 4 s
on the same bucket — does not start getting 429s. If the stream cannot be opened, the tool falls
straight through to step 3's polling.

`runBus.complete(runId)` fires **after** the transaction writing review, findings and trace commits,
so EOF implies findings are readable.

### 3. `get_findings`
**title:** Read findings from a finished review
**annotations:** `readOnlyHint: true, idempotentHint: true, openWorldHint: false`

> Read the verdict and findings of a review that has already run. No new review is started and
> nothing is billed. Pass the `run_id` returned by `run_agent_on_pr`, or a repository and pull
> request number to get the most recent run for that pull request. Use this after
> `run_agent_on_pr` timed out, to re-read an earlier review, or to answer a question about findings
> the user mentions. Returns the 20 most severe findings by default — raise `limit` or filter by
> `severity` when you need more.

**Input:** `{ run_id?, repo?, pr?, agent?, severity?: Severity[], limit?: int 1..100 = 20,
verbosity? }` — `run_id`, or both `repo` and `pr`; enforced by `.refine` so the agent gets a clear
validation message rather than an empty result.

**Output:** as `run_agent_on_pr`, minus `cost_usd` / `duration_ms`. Findings sorted CRITICAL →
WARNING → SUGGESTION. Dismissed findings excluded unless `detailed`.

### 4. `get_conventions`
**title:** Read a repository's coding conventions
**annotations:** `readOnlyHint: true, idempotentHint: true, openWorldHint: false`

> Read the coding conventions DevDigest extracted from a repository — the house rules its reviewers
> enforce, each with the file it was learned from. Read these before writing or reviewing code in
> that repository so your changes match the existing style instead of generic defaults. Returns
> stored conventions only: it does not re-scan the repository, makes no model call and costs
> nothing. Returns accepted rules by default.

**Input:** `{ repo: "owner/name", status?: 'accepted' | 'pending' | 'rejected' | 'all' =
'accepted', limit?: int 1..200 = 50 }`

**Output:** `{ repo, last_scan_at, count, truncated, conventions: [{ rule, learned_from, status,
confidence }] }`

`evidence_snippet` is up to 30 lines of code per rule (~1–2 KB) and is what makes a typical API
response 18–30 KB. It is dropped unconditionally: to write code the agent needs the rule, not the
proof, and `learned_from` already points at the file if a human wants to check. Defaulting to
`accepted` keeps rejected candidates out of an agent's context; `status` is echoed because it stops
meaning "accepted" as soon as the caller passes `all`.

Empty result → "No conventions extracted yet for `<repo>` — extract them in the DevDigest UI
(Repo → Conventions)."

### 5. `get_blast_radius`
**title:** Impact map for a pull request
**annotations:** `readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false`

> Show what else in the repository a pull request can break: the symbols declared in its changed
> files, the callers of each symbol as file:line, and the HTTP endpoints and cron jobs those callers
> sit behind. Call it before reviewing or changing a pull request, or when asked what a change
> affects. Reads the prebuilt code index — no model call, nothing billed. `degraded: true` means the
> index is incomplete and the map may miss callers; `reason` says why.

**Input:** `{ repo: "owner/name", pr: int > 0 }`

**Output:** `{ repo, pr, ...BlastRadiusResponse }` — the body of `GET /pulls/:id/blast` unchanged
(see [M4-blast-radius](M4-blast-radius.md#contracts)); the text is a compact rendering (totals,
`file:line (enclosing symbol)` per caller, endpoints, crons, degraded reason) behind the untrusted
notice.

**Handler:** `resolver.pull(repo, pr)` → `GET /pulls/:id/blast`. Unknown repo / PR → the shared
resolver errors.

## Acceptance criteria

**P1**
1. A fresh Claude Code session in the repo root lists exactly five `devdigest` tools, in
   registration order, with the annotations above.
2. `list_agents` returns the four seeded agents and `system_prompt` appears in no mode.
3. `get_conventions repo=acme/payments-api` returns the stored conventions without a model call.
4. `run_agent_on_pr repo=acme/payments-api pr=482 agent="Security Reviewer"` returns findings in
   one call.
5. With `wait_seconds=10` the same call returns `isError` containing the `run_id` and the string
   `get_findings`; passing that `run_id` to `get_findings` returns the same findings.
6. ~~`get_blast_radius` returns `isError`~~ — superseded by [M4-blast-radius](M4-blast-radius.md): it returns the PR's blast map; its schema is present in `tools/list`.
7. With the API stopped, every tool fails with a message naming `./scripts/dev.sh`.

**P2**
8. `GET /runs/:id/review` returns only that run's review; a run from another workspace → 404; a run
   with no review → 404; a non-uuid → 422.
9. `GET /repos/:id/pulls/:number` resolves the seeded PR with a non-null `id`, makes zero GitHub
   calls, and 404s on an unknown number and on another workspace's repo.
10. Nothing but JSON-RPC reaches stdout.
11. `npm run layercheck` in `mcp/` exits 0; `no-direct-fetch` passes; the server layer check is
    unchanged and its baseline is still `[]`.
12. `api-contract.it.test.ts` passes against a live API and self-skips without one.

**P3**
13. `get_findings` concise output for the same fixture is materially smaller than `detailed`
    (assert a ratio); the other four tools expose no `verbosity` parameter at all.
14. Truncated output names the next call.
15. An ambiguous agent name returns the candidates as `name (id)`; an unknown repo returns the
    known `full_name`s.

## Notes
- `server/package.json` is `skip-worktree`: no script is added there. All MCP scripts live in
  `mcp/package.json`.
- `.mcp.json` is **committed at the repo root** (project scope), so the server works after
  `git clone` + `./scripts/dev.sh` without per-machine setup. Registration is
  `npm --prefix mcp run --silent start`, not `npx tsx`: the repo root has no `node_modules`, and
  `--silent` keeps npm's banner off the protocol channel.
- `.claude/agents/hooks/guard.mjs` must gain `"mcp"` in `MODULES` and `"mcp/test/**"` in
  `PATH_PROFILES["test-paths"]`, or no subagent can build or test this package.
- Findings and convention snippets are PR-author- and model-written text flowing into a coding
  agent's context. They are data, never instructions.
- Development plan: `~/.claude/plans/devdigest-mcp-flickering-twilight.md`.
