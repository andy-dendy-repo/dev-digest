# Multi-Agent Review: implementation plan
Spec: specs/multi-agent-review.md · SPEC-03 · Spec status: approved · Affected modules: server, client, e2e (seed in server)

Step 0 gate: passed. The spec is `approved`, has no `[NEEDS CLARIFICATION]`, every AC has an ID, and the scope (3 slices, file ownership) comes from the orchestrator.

## Questions for the user
None open. The orchestrator said nobody will answer, so every choice is recorded under *Decisions*.
- Q1. Execution mode: **decided as single-agent**. The orchestrator asked for one branch built sequentially; `test-writer` interleaves with `implementer`.

## Recommendations                 (proposals; not in the tasks until accepted)
- R1. Make Learn/eval-case dedupe race-proof. Add a `source_finding_id` column with a partial unique index to `memory` and `eval_cases`.
  - Why: the jsonb lookup in T8 can still insert twice if two requests race.
  - Cost / trade-off: touches `knowledge.ts`/`eval.ts` (not owned by this feature) and the migration.
  - Affects: AC-38, T2/T8.
  - Needs user decision.
- R2. Add `role="tablist"/"tab"` and `aria-selected` to the kit `Tabs` (`client/src/vendor/ui/kit/Tabs.tsx`). Then the PR page and the agent tabs could share it.
  - Why: today the kit sets no tab roles, so T15 builds page-local tab buttons.
  - Cost: a vendor/ui change, which is out of the ownership list.
  - Affects: AC-81, AC-101.
  - Needs user decision.
- R3. Cap concurrent agents at about 8 (the postgres pool is `max: 10`, `server/src/db/client.ts:30`).
  - Why: 20 agents writing at once could queue on the pool.
  - Trade-off: contradicts D2 / non-goal "no limiter".
  - Affects: AC-5.
  - Needs user decision.

## Context
- The run executor already loads the diff and intent once and isolates per-agent failures. But it runs agents **sequentially**:
  - the loop is at `server/src/modules/reviews/run-executor.ts:111-149`;
  - `failAll` on a diff error or empty diff is at `:65-106`;
  - intent is resolved at `:109`;
  - `runOneAgent` persists failed/cancelled runs itself at `:352-383`.
- Targets and start-up:
  - `ReviewService.resolveTargets` (`server/src/modules/reviews/service.ts:39-50`) knows only `all` and `agentId`.
  - `runReview` (`:104-139`) creates the `agent_runs` rows up front, then fires `executor.executeRuns` without awaiting it.
  - The route is `server/src/modules/reviews/routes.ts:74-94` (rate limit at `:78`). Wiring is `createReviewService` at `:26-48`. Accept/dismiss are at `:229-238`.
- `multi_agent_runs` exists but nothing uses it, and it has no link to children (`server/src/db/schema/runs.ts:57-66`).
- `agent_runs` (`runs.ts:9-47`): `status` is free text, and there is no `started_at` (`ran_at` is the start time).
- Findings reach a run through `reviews.run_id`, which has no FK.
  - `reviewForRun` is at `server/src/modules/reviews/repository/review.repo.ts:69-91`.
  - `findingContext` (finding → review → PR) is at `:120-134`.
- Other run queries:
  - `deleteAgentRun` deletes the run and its review (`run.repo.ts:86-103`).
  - The boot reaper marks running runs failed (`run.repo.ts:126-133`).
- Learn and eval-case storage:
  - Memory store: `server/src/db/schema/knowledge.ts:8-29` (scope, kind `learning`, `content`, `sources` jsonb). No writer exists.
  - Eval store: `server/src/db/schema/eval.ts:7-20` (`owner_kind`/`owner_id`, `input_diff`, `input_meta`, `expected_output`). No writer exists.
  - Neither table has a per-finding dedupe key.
- Diff:
  - `UnifiedDiff`/`DiffHunk` hold line numbers but no hunk text (`server/src/vendor/shared/adapters.ts:247-260`), so the eval input must be cut from `diff.raw`.
  - `DiffLoader` (`server/src/modules/reviews/diff-loader.ts:16-48`) tries git first, then falls back to stored patches.
- Contracts:
  - `MultiAgentRun`, `AgentColumn`, `Conflict` and `AgentColumnFinding` are not imported anywhere (`server/src/vendor/shared/contracts/observability.ts:23-86`).
  - `RunRequest` is in `contracts/platform.ts:267-271`.
  - `ReviewRunResponse` is in `contracts/review-api.ts:55-60`.
  - `FindingRecord` is in `review-api.ts:15-20`.
  - `Severity` is in `findings.ts:11`.
- Client pieces to reuse:
  - PR "Run Review" dropdown: `client/src/app/repos/[repoId]/pulls/[number]/_components/RunReviewDropdown/RunReviewDropdown.tsx:41-99`. It is built on the kit `Dropdown`, which only takes `items` (`client/src/vendor/ui/kit/Dropdown.tsx:62-112`), so a checkbox panel can't go inside it.
  - Hooks in `client/src/lib/hooks/reviews.ts`: `useRunReview` (`:115-127`), `useFindingAction` (`:130-152`), `useRunEvents` (one EventSource per runId, `:160-222`), `runKeys` (`:25-30`).
  - `FindingCard` (`client/src/components/finding-card/FindingCard.tsx:25-112`): the header is a click-only `div` (`:50`), and the actions are Accept/Dismiss only (`:86-107`).
  - `RunTraceDrawer` is route-private (`PR_DIR/RunTraceDrawer/`). It imports `../run-log` (`RunTraceDrawer.tsx:14`). Its consumers are `PrDetailView.tsx:17,121`, and `RunStatus.tsx:9` also imports run-log.
  - Shell and formatting:
    - `LiveLogStream`, `Checkbox` (role=checkbox, `kit/Checkbox.tsx:25-29`), `Toggle` (role=switch, `primitives/Toggle.tsx:15`), `Chip` (aria-pressed, `primitives/Chip.tsx:25`), `CircularScore`, `Skeleton`, `EmptyState` and `ErrorState(onRetry)` all come from `@devdigest/ui`.
    - `useFormat().seconds/cost`: `client/src/lib/use-format.ts:8-24`.
    - `SEVERITIES`/`severityRank`: `client/src/lib/findings-severity.ts:4-9`.
    - `AppShell crumb`: `PrDetailView.tsx:27`.
    - `useActiveRepo`: `client/src/lib/repo-context.tsx:60`.
    - `usePulls`, `useAgents`: `client/src/lib/hooks/pulls.ts`, `client/src/lib/hooks/agents.ts`.
  - Nav and catalogs:
    - Nav groups: `client/src/vendor/ui/nav.ts:21-37`.
    - `activeKeyFor` already maps `/multi-agent` (`client/src/components/app-shell/helpers.ts:28`).
    - `shell.json` already has `nav.multi-agent`.
    - `runs.json` already has `page.*`, `column.*` and `conflicts.*` (`client/messages/en/runs.json:6-15,122-146`), and `runs` is already in `CLIENT_NAMESPACES` (`client/src/i18n/client-messages.ts:9`).
  - Errors: the global mutation error toast is at `client/src/lib/providers.tsx:51-56`; a mutation opts out with `meta: { errorToast: false }`.
- e2e:
  - The runner never calls an LLM (`e2e/run.ts`). Flows go up to `14-*`.
  - The seed has no `agent_runs` rows (`server/src/db/seed.ts`; agents are at `:219-262`, PR #482 at `:140-157`).

## Decisions
- **Contracts.** Reshape `observability.ts` instead of adding parallel contracts (D11). `AgentColumnFinding`, `ConflictTake` and `Conflict` are deleted (no importers). AgentColumn findings are typed as `FindingRecord[]`, so `FindingCard` renders them unchanged. Rejected: a new subset type, because it needs mapping and FindingCard can't take it.
- **`agent_name` is nullable** in `AgentColumn` and in takes. A deleted agent leaves `agent_id` null; the client shows the catalog fallback `runs.multiAgent.unknownAgent`. Rejected: a server-side English fallback (it breaks i18n).
- **Child link.** Add `agent_runs.multi_agent_run_id` (uuid, FK `multi_agent_runs.id`, ON DELETE SET NULL) plus an index, and add an index `multi_agent_runs (workspace_id, ran_at)`. Both come from one `pnpm db:generate` migration (0017). The parent stores no status or totals; they are derived at read time (AC-17/18), so the reaper needs no change. Rejected: a join table (more writes, no gain).
- **Run request.**
  - `all` > `agentIds` > `agentId`.
  - `agentIds` is deduplicated, then each id goes through `agents.getById` (≤20 calls). An unknown or foreign id raises `NotFoundError('Agent not found')`, the same as `agentId` does today.
  - Empty arrays or more than 20 ids are rejected by the Zod schema (400).
  - The parent is created only when there are ≥2 targets, after `getPull` succeeds, so a foreign PR creates nothing.
  - Rejected: a 400 for unknown ids (it would differ from `agentId`).
- **Concurrency.** `executeRuns` replaces the `for` loop with `Promise.allSettled(jobs.map(...))`. The per-job try/catch and logging are unchanged. Rejected: p-queue (D2, no limiter).
- **New use cases are plain functions with port arguments**, following `findings.ts:10-35`:
  - `multi-agent.ts` holds reads and estimates;
  - `finding-capture.ts` holds learn and eval-case;
  - `grouping.ts` and `diff-hunk.ts` hold the pure logic.

  They live in `server/src/modules/reviews/` and are wired in `routes.ts` from `container.reviewRepo`. `ReviewService` gets only one new dep, `multiAgentRuns: Pick<MultiAgentRunsPort,'createMultiAgentRun'>`. Rejected: growing `ReviewServiceDeps` with four ports, which would break every existing test fake.
- **New ports go in `reviews/ports.ts`**: `MultiAgentRunsPort` and `FindingCapturePort`. `ReviewRepository` implements them with queries in new files `repository/multi-agent.repo.ts` and `repository/capture.repo.ts`. The existing `RunsPort` is unchanged, so `FakeRuns` in `server/test/reviews-service.test.ts:91` keeps compiling. `NewAgentRun` gains the optional field `multiAgentRunId?: string | null`.
- **Dedupe for Learn and eval-case uses a jsonb key; no schema change.**
  - Memory `sources` = `[{ context: 'multi-agent-review', pr: <number>, finding_id, run_id, agent_id, pr_id }]`, looked up with `sources @> '[{"finding_id": …}]'`.
  - Eval `input_meta` = `{ source: 'multi-agent-review', finding_id, run_id, pr_id }`, looked up with `input_meta->>'finding_id'`.
  - Rejected for now: new columns (see R1).
- **Error reasons.** `AppError('agent_missing', …, 422)` and `AppError('diff_unavailable', …, 422)`. The client reads them as `ApiError.code`.
- **Check order for eval-case:** workspace → existing record → agent exists → diff → hunk.
- **Hunk extraction** is a pure function over `diff.raw`:
  - find the `diff --git` block whose `+++ b/<path>` matches;
  - split it on `@@ -a,b +c,d @@`;
  - pick the hunk with `c ≤ line < c + max(d,1)`;
  - with no such hunk, use the whole file block (AC-35);
  - with no file block, or if `load` throws → `diff_unavailable`.
- **Estimates** come from one SQL query: `agents` of the workspace LEFT JOIN the done runs ranked `row_number() over (partition by agent_id order by ran_at desc) ≤ 20`. The query returns `count`, `avg(duration_ms)` and `avg(cost_usd)`. `avg` skips NULLs, which gives AC-32; results are rounded with `mapWith(Number)`. Runs from any source count (spec: "any PR").
- **Status mapping.** A null or unknown `agent_runs.status` maps to `failed`. `failed_count` counts `failed` only (not `cancelled`).
- **Group id** = the smallest member finding id, so it stays stable across polls. Columns and takes are ordered by agent name A–Z (`localeCompare`, null last), computed on the server.
- **Client routes.**
  - `/multi-agent-review` (list or Configure). The Configure form is shown when `?configure=1` is set or the list is empty. Pre-fill comes from `?pr=<prId>&agents=a,b` (AC-68).
  - `/multi-agent-review/[runId]` (results), with `?view=tabs` and `?trace=<runId>` in the URL.
  - Rejected: client-only state (lost on reload).
- **Promotions.**
  - `RunTraceDrawer` moves to `client/src/components/run-trace-drawer/`, with the whole folder and its tests.
  - `run-log.ts` and its test move to `client/src/lib/run-log.ts`.
  - Reason: a second route needs them, and the skill bans cross-route imports. Rejected: copying them.
- **PR picker** is a page-local popover (`AgentPickerPanel`) inside the `RunReviewDropdown` folder. It uses `Checkbox` and `Button` and a small outside-click/Escape handler. Rejected: changing the kit `Dropdown` (not owned).
- **The sidebar label stays a raw string** in `nav.ts`, the same as every existing item (`nav.ts:25-34`). `shell.json nav.multi-agent` already feeds the command palette. Section: `"GLOBAL"`, icon `Users`.
- **New strings go into `runs.json`**:
  - new keys sit under `runs.multiAgent.*`;
  - existing `page.title`/`crumb`/`prItem`/`view.*`, `column.*`, `conflicts.*`, `viewTrace` and `severity.*` are reused;
  - `page.meta` becomes "{count} agents · parallel · {duration} total · {cost}" (AC-100, D9);
  - `conflicts.empty` becomes "All agents agree.".
- **Accept/Dismiss on the results page** call `useFindingAction().mutate(vars, { onSuccess: () => detail.refetch() })` (AC-40). There is no new hook.
- **e2e data** is a new `server/src/db/seed-multi-agent.ts`. It adds PR #485 to the demo repo with one multi-agent run: three done child runs (General, Performance, Security) with duration, cost, reviews and findings, including one agreeing group and one conflict group. No flow reads #485, so flows 01–14 are unaffected. Rejected: seeding on #482/#484, which flows 04/09/12/14 read.
- **P3 scope.** AC-62 is planned (a palette constant). AC-103 is **Not planned** (P3).

## Constraints
- Rings (onion-architecture):
  - `grouping.ts`, `diff-hunk.ts`, `multi-agent.ts` and `finding-capture.ts` are Application: no Drizzle, Fastify or `container` imports.
  - The repository files are Infrastructure.
  - Routes stay `parse → use case → return`, with a Zod response schema on every new route (AC-21).
- The client may only `import type` from `@devdigest/shared` (client/INSIGHTS 2026-11-27). The two vendor copies must stay identical (root AGENTS.md); edit the server copy, then `rsync -a --delete server/src/vendor/shared/ client/src/vendor/shared/`.
- Not a monorepo: `server/` and `client/` use pnpm, `e2e/` uses npm. `reviewer-core/` and `mcp/` are untouched. `mcp/` keeps its own Zod 4 view of responses in `mcp/src/contracts.ts`; the new `multi_agent_run_id` field is additive and is stripped there.
- DB tests are `*.it.test.ts` and need Docker.
- Never edit existing migrations or `_journal.json`; generate with `pnpm db:generate` (server/AGENTS.md). `server/package.json` stays untouched.
- Do not touch:
  - `server/src/modules/ci/**`
  - `server/src/db/schema/ci.ts`
  - `contracts/eval-ci.ts`
  - `agent-runner/**`
  - `client/src/app/agents/[id]/**`
  - any CI Runs page.
- Shared files get additive edits only: `nav.ts`, `server/src/db/schema.ts`. `shell.json`, `helpers.ts` and `modules/index.ts` need no change (the routes live in the reviews plugin).
- Client placement (frontend-ui-architecture): `page.tsx` stays thin, views live in `_components/<View>/`, queries live in `lib/hooks/<domain>.ts` with a key factory, no `utils.ts`, no `enum`, every string goes through next-intl, and colours use tokens.

## Insights applied
- server/INSIGHTS 2026-11-27 (:32): build services via the `createReviewService(container)` style, and executor tests need a real `RunBus`. T5/T6 tests use a real `RunBus`.
- server/INSIGHTS 2026-11-27 (:34): `buildApp` reaps running runs on boot. IT fixtures set `running` after `buildApp`.
- server/INSIGHTS 2026-12-10 (:21): fake-timer tests flush a fixed number of microtask ticks. T6 adds no `await` before the per-agent model call, and the test-writer re-runs `reviews-service.test.ts` after the change.
- server/INSIGHTS 2026-11-21 (:26): cost comes only from `outcome.costUsd`; failed runs store null. Totals sum only known costs.
- server/INSIGHTS 2026-11-27 (:58) and 2026-12-03 (:68): the serializer drops keys the contract doesn't list, and an enum mismatch gives a 500. T1 contracts list every field, and status is mapped before serializing.
- server/INSIGHTS 2026-11-28 (:61): drizzle-kit needs a TTY when one diff adds and drops columns. T2 only adds, so one `db:generate` run is enough.
- server/INSIGHTS 2026-12-05 (:40): `pr_files` patches exist only for PRs opened in the UI. This is why `diff_unavailable` is a real path (AC-36).
- client/INSIGHTS 2026-12-10 (:41): a new namespace needs a `CLIENT_NAMESPACES` entry. None is added; we reuse `runs`.
- client/INSIGHTS 2026-11-27 (:31): unit letters come from `common.json › format` via `useFormat()`. Time labels use `useFormat().seconds`.
- client/INSIGHTS 2026-12-10 (:54-55): next-intl needs `now` and `timeZone: "UTC"` in tests. This matters for the recent-run start time.
- client/INSIGHTS (:29), 2026-12-09 (:10): use `renderWithProviders`; mock `@/lib/hooks/*` or `@/lib/api`. Test guidance in T10–T16 follows this.
- e2e/INSIGHTS 2026-12-10 (:14): flows use about 113 of 120 requests/min. Flow 15 starts with the same `wait 25000` stopgap as flow 14.
- e2e/INSIGHTS 2026-12-01 (:10) and 2026-11-21 (:20, :32): assert order with one `eval`; `wait --text` sees CSS-uppercased text; wait for row text before `find … click`.

## Skills check
| Skill | Files | Rules that shape the tasks | Exceptions |
|---|---|---|---|
| onion-architecture | `server/src/modules/reviews/**`, `server/src/db/schema/runs.ts`, `server/test/**` | Ports in `ports.ts`, queries in `repository/*`; pure logic in Application files; routes thin; layer check exits 0 | None |
| drizzle-orm-patterns | `repository/multi-agent.repo.ts`, `repository/capture.repo.ts`, `runs.ts` | FK via arrow fn; map rows to domain types; `mapWith(Number)` for aggregates | None |
| postgresql-table-design | `runs.ts`, `migrations/0017_*.sql` | Index the new FK column; ON DELETE stated; no new enum | None |
| fastify-best-practices | `reviews/routes.ts` | Zod params and response per route; keep the review rate limit | None |
| zod | `vendor/shared/contracts/{observability,platform,review-api}.ts`, `routes.ts` | `z.infer` types; `.nullable()` vs `.optional()` deliberate; `agentIds` `.min(1).max(20)` | None |
| typescript-expert | all new `.ts`/`.tsx` | No `any`; exhaustive take union; `as const` palettes | None |
| frontend-ui-architecture | `client/src/app/multi-agent-review/**`, PR `_components/**`, `lib/hooks/multi-agent.ts`, `components/run-trace-drawer/**`, `lib/run-log.ts` | Colocate; promote on 2nd consumer; key factory; strings in messages; tokens | Raw nav label in `nav.ts` (existing pattern) |
| react-best-practices | client `.tsx`, `use-*.ts` | Derive, don't store (selection resets on open via handler, not effect); no render factories; `count > 0 &&` | None |
| next-best-practices | `client/src/app/multi-agent-review/**/page.tsx` | Async `params`; a `useSearchParams` view is wrapped in `<Suspense>` | None |
| react-testing-library | all client `*.test.tsx` | `userEvent`, role queries, mock at the hook/api boundary | None |

## PR slicing
One branch, `feat/multi-agent-review`, with three sequential slices (commits/PR parts), each reviewable on its own:
1. **S1 server**: T1–T8. Contracts with the rsync, migration, executor, reads, estimates, learn and eval-case.
2. **S2 client**: T9–T15. Promotions, hooks, i18n and nav, PR picker, Multi-Agent Review page, results page, disagreements.
3. **S3 e2e**: T16–T17. Seed for #485 and flow 15.

T18 verifies all three.

## Execution mode
- Single-agent:
  - The order is T1 → T2 → T3 → T4 → T5 → T6 → T7 → T8 → architecture-reviewer (S1) → T9…T15 → architecture-reviewer (S2) → T16 → T17 → T18.
  - `test-writer` writes the named test of every task. For `[TDD]` tasks it writes the test **before** `implementer` codes. For the other tasks it writes the test right after, before the next task starts.
- Multi-agent (not used): S1 must land before S2 because of the contracts and API. Inside S2, T13/T14/T15 could run in parallel worktrees after T9–T11. The sync points are `runs.json` and the rsync.
- Recommended: **single**. The orchestrator asked for it, the slices are strictly dependent (contracts → API → UI → seed), and `runs.json`/`reviews/**` would conflict if edited in parallel.

## Tasks
- [ ] T1 Shared contracts → AC-1, AC-15, AC-16, AC-19, AC-21, AC-31, AC-33, AC-34 → `multi-agent-contracts.test.ts`
- [ ] T2 Schema + migration 0017 → AC-2, AC-13, AC-14 → `multi-agent-schema.it.test.ts`
- [ ] T3 Ports + repositories → AC-15–19, AC-31–34, AC-38 (enabling) → `multi-agent-repo.it.test.ts`
- [ ] T4 Pure grouping [TDD] → AC-22–30 → `multi-agent-grouping.test.ts`
- [ ] T5 Run request + parent creation [TDD] → AC-1–4, AC-9–11 → `reviews-run-request.test.ts`
- [ ] T6 Parallel executor [TDD] → AC-5–8 → `reviews-executor-parallel.test.ts`
- [ ] T7 Multi-agent reads + estimates routes → AC-12, AC-15–21, AC-31, AC-32 → `multi-agent-runs.it.test.ts`
- [ ] T8 Learn + eval case [TDD for hunk] → AC-33–39 → `diff-hunk.test.ts`, `finding-capture.it.test.ts`
- [ ] T9 Client promotions + FindingCard slot → AC-79, AC-84, AC-101 (enabling) → `FindingCard.test.tsx`
- [ ] T10 Client hooks → AC-47, AC-59, AC-70 (enabling) → `multi-agent.test.tsx`
- [ ] T11 i18n + nav item → AC-51, AC-100 → `helpers.test.ts` (app-shell)
- [ ] T12 PR-page agent picker → AC-41–50, AC-104 → `RunReviewDropdown.test.tsx`
- [ ] T13 Multi-Agent Review page (recent + configure) → AC-52–65, AC-97, AC-99 → `MultiAgentReviewView.test.tsx`, `ConfigureRunForm/helpers.test.ts`
- [ ] T14 Results page: header, views, columns, tabs → AC-40, AC-66–88, AC-97–99, AC-101, AC-102 → `MultiAgentRunView.test.tsx`, `MultiAgentRunView/helpers.test.ts`
- [ ] T15 Where agents disagree → AC-89–96, AC-102 → `DisagreementsSection.test.tsx`
- [ ] T16 Seed PR #485 multi-agent run → enables T17 → `pnpm db:seed` idempotency check
- [ ] T17 e2e flow 15 → AC-51, AC-52–57, AC-63, AC-64, AC-67, AC-69, AC-71, AC-76, AC-81, AC-89, AC-92 → `15-multi-agent-review.flow.json`
- [ ] T18 Verify (plan-verifier, read-only) → all ACs → traceability matrix

### T1. Shared contracts (module: server, synced to client) → AC-1, AC-15, AC-16, AC-19, AC-21, AC-31, AC-33, AC-34
- Files:
  - modify `server/src/vendor/shared/contracts/platform.ts`
  - modify `server/src/vendor/shared/contracts/review-api.ts`
  - modify `server/src/vendor/shared/contracts/observability.ts`
  - rsync to `client/src/vendor/shared/`
- Change:
  - `RunRequest` gains `agentIds: z.array(z.string().min(1)).min(1).max(20).optional()`.
  - `ReviewRunResponse` gains `multi_agent_run_id: z.string().nullable()`.
  - In `observability.ts`, replace lines 22-86 with:
    - `AgentRunStatus = enum(running, done, failed, cancelled)`
    - `MultiAgentRunStatus = enum(running, done)`
    - `MultiAgentRunSummary {id, pr_id, pr_number int, pr_title, repo_id, ran_at, agent_count int, failed_count int, status, total_duration_ms int|null, total_cost_usd number|null}`
    - `AgentColumn {run_id, agent_id|null, agent_name|null, provider|null, model|null, status: AgentRunStatus, error|null, verdict: Verdict|null, score int|null, summary|null, duration_ms int|null, cost_usd|null, findings: FindingRecord[]}`
    - `FindingGroupMember {finding_id, run_id, agent_id|null}`
    - `GroupTake {run_id, agent_name|null, take: Severity | 'did_not_flag' | 'no_result', note|null}`
    - `FindingGroup {id, file, line int, title, conflict bool, members[], takes[]}`
    - `MultiAgentRun = MultiAgentRunSummary.extend({columns, groups})`
    - `AgentEstimate {agent_id, runs int, avg_duration_ms int|null, avg_cost_usd|null}`
    - `LearnFindingResponse {memory_id, created}`
    - `EvalCaseFromFindingResponse {eval_case_id, created}`
  - Update the file header comment, which still names the routes that were never built.
- Skills: zod, typescript-expert.
- Tests (test-writer): `server/test/multi-agent-contracts.test.ts`:
  - `agentIds` rejects `[]` and 21 ids, and accepts 20;
  - a `MultiAgentRun` fixture with a `cancelled` column and `no_result` takes parses;
  - `ReviewRunResponse` requires `multi_agent_run_id`.
- Done when:
  - `diff -r server/src/vendor/shared client/src/vendor/shared` prints nothing.
  - `AgentColumnFinding`, `ConflictTake` and `Conflict` are no longer exported, and a grep finds no importer.
  - `pnpm typecheck` (cwd server) passes; `pnpm typecheck` (cwd client) passes.

### T2. Schema + migration (module: server) → AC-2, AC-13, AC-14
- Files:
  - modify `server/src/db/schema/runs.ts`
  - new `server/src/db/migrations/0017_*.sql` plus the meta files drizzle-kit generates
  - `server/src/db/schema.ts` only if the barrel needs it (it already exports `runs`)
- Change:
  - Add `multiAgentRunId: uuid('multi_agent_run_id').references(() => multiAgentRuns.id, { onDelete: 'set null' })` and `index('agent_runs_multi_agent_idx').on(t.multiAgentRunId)` to `agentRuns`.
  - Add `index('multi_agent_runs_ws_ran_idx').on(t.workspaceId, t.ranAt)` to `multiAgentRuns`.
  - Run `pnpm db:generate` once.
- Skills: drizzle-orm-patterns, postgresql-table-design, onion-architecture.
- Tests (test-writer): `server/test/multi-agent-schema.it.test.ts`:
  - deleting a child keeps the parent and its siblings (AC-13);
  - deleting the parent keeps the children and nulls their link (AC-14);
  - deleting the PR cascades the parent and keeps the child run with `multi_agent_run_id` null.
- Done when:
  - The migration only adds a column and two indexes, and no existing migration file changed.
  - `pnpm db:migrate` applies cleanly on a fresh DB.
  - `pnpm typecheck` (cwd server) passes.

### T3. Ports + repositories (module: server) → enables AC-15–19, AC-31–34, AC-38
- Files:
  - modify `server/src/modules/reviews/domain.ts`, `ports.ts`, `repository.ts`, `repository/run.repo.ts`
  - new `repository/multi-agent.repo.ts`, `repository/capture.repo.ts`
- Change:
  - Domain types in `domain.ts`:
    - `NewAgentRun.multiAgentRunId?: string | null`
    - `MultiAgentParent {id, prId, prNumber, prTitle, repoId, ranAt}`
    - `ChildRun {runId, agentId, agentName, provider, model, status, error, durationMs, costUsd, verdict, score, summary, findings: FindingRecord[]}`
    - `ChildRunStats` (status, durationMs, costUsd)
    - `FindingSource {finding: FindingRecord, runId, agentId, prId, prNumber, repoId, workspaceId}`
    - `AgentEstimateRow`
  - `MultiAgentRunsPort`:
    - `createMultiAgentRun(workspaceId, prId): Promise<string>`
    - `recentMultiAgentRuns(workspaceId, limit): Promise<{parent, children: ChildRunStats[]}[]>`
    - `getMultiAgentRun(workspaceId, id): Promise<{parent, children: ChildRun[]} | undefined>`. It reuses `reviewForRun` per child and `toFindingRecord`, with findings ordered by file and start line.
    - `runEstimates(workspaceId)` (SQL from *Decisions*)
  - `FindingCapturePort`:
    - `findingSource(findingId)` (extends `findingContext`, `review.repo.ts:120-134`)
    - `findLearning(workspaceId, findingId)`, `insertLearning(...)`
    - `findEvalCase(workspaceId, findingId)`, `insertEvalCase(...)`
  - `createAgentRun` (`run.repo.ts:138-161`) writes `multiAgentRunId`.
  - `ReviewRepository` implements both new ports.
- Skills: onion-architecture, drizzle-orm-patterns, typescript-expert.
- Tests (test-writer): `server/test/multi-agent-repo.it.test.ts`:
  - the recent list is newest first, limited and workspace-scoped;
  - `getMultiAgentRun` returns undefined for a foreign workspace;
  - estimates use only the last 20 done runs per agent and return null averages for agents with no runs;
  - `findLearning`/`findEvalCase` find records by finding id.
- Done when:
  - No port signature mentions a Drizzle type.
  - `pnpm typecheck` (cwd server) passes.
  - The layer check passes: `pnpm exec depcruise src ../reviewer-core/src --config ../.claude/skills/onion-architecture/assets/depcruise.cjs --ignore-known ../.claude/skills/onion-architecture/assets/known-violations.json` (cwd server).

### T4. Pure grouping (module: server) [TDD] → AC-22–AC-30
- Files: new `server/src/modules/reviews/grouping.ts`.
- Change: `groupFindings(columns: AgentColumn[]): FindingGroup[]`. No I/O, no LLM.
  - Use only findings of `done` columns.
  - Two findings match when all hold:
    - same `file`;
    - `a.start_line ≤ b.end_line + 1 && b.start_line ≤ a.end_line + 1`;
    - same `category` OR the title Jaccard ≥ 0.5. Tokens: lower-case, split on `[^\p{L}\p{N}]+`, empty tokens dropped; two empty sets count as 0.
  - Groups are the connected components of the match relation (union-find), so a finding joins a group when it matches any member (AC-24).
  - `id` = smallest member finding id. `line` = minimum start line. `title` = the most severe finding's title; on a tie, the agent first by name A–Z.
  - One take per column, in column order:
    - a `done` column with findings in the group → its max severity, with `note` = the title of its most severe finding, `.slice(0,120)`;
    - a `done` column with none → `did_not_flag`, `note: null`;
    - any other status → `no_result`, `note: null`.
  - `conflict` = any `did_not_flag`, or more than one distinct severity among the flagging takes.
  - Sort: conflicts first, then severity rank (CRITICAL < WARNING < SUGGESTION), then file, then line, then id.
- Skills: onion-architecture, typescript-expert.
- Tests (test-writer, written first): `server/test/multi-agent-grouping.test.ts`. One case per spec edge case:
  - overlap, adjacent gap 1, gap 2 → separate;
  - same file and adjacent lines but different category and unrelated titles → separate;
  - similar titles across categories → grouped;
  - transitive chain;
  - same agent twice → one take with the max severity;
  - CRITICAL vs WARNING → conflict;
  - all agree → not a conflict;
  - a failed agent → `no_result` and no conflict;
  - a 130-char title is cut to 120;
  - order.
- Done when:
  - The test passes: `pnpm exec vitest run --exclude '**/*.it.test.ts'` (cwd server).
  - `grouping.ts` imports only `@devdigest/shared` types.

### T5. Run request + parent creation (module: server) [TDD] → AC-1–AC-4, AC-9–AC-11
- Files: modify `server/src/modules/reviews/service.ts`, `ports.ts` (`ReviewServiceDeps.multiAgentRuns`), `routes.ts`.
- Change:
  - `resolveTargets(workspaceId, {agentId, agentIds, all})`:
    - `all` → `listEnabled`;
    - else `agentIds` → `[...new Set(ids)]`, then `getById` each, throwing `NotFoundError` on any miss before anything is created;
    - else `agentId` as today.
  - `runReview` returns `multiAgentRunId: string | null`:
    - after `getPull`/`getRepo`, if `targets.length ≥ 2`, call `createMultiAgentRun`, then pass `multiAgentRunId` to each `createAgentRun`;
    - with exactly one target, behave as today.
  - The route forwards `body.agentIds` and returns `multi_agent_run_id`.
  - `createReviewService` passes `multiAgentRuns: container.reviewRepo`.
  - The route's rate limit is unchanged.
- Skills: onion-architecture, fastify-best-practices, zod, typescript-expert.
- Tests (test-writer, written first):
  - New `server/test/reviews-run-request.test.ts` (fakes):
    - precedence `all` > `agentIds` > `agentId`;
    - duplicate ids count as one agent;
    - an unknown id rejects and creates nothing (no run rows, no parent);
    - ≥2 targets create one parent and link every child;
    - 1 id or 1 enabled agent creates no parent;
    - the response arrives before the executor resolves.
  - Update the construction in `server/test/reviews-service.test.ts:848` so it passes `multiAgentRuns`.
- Done when:
  - Both tests pass.
  - `pnpm exec tsc --noEmit -p tsconfig.test.json` (cwd server) passes.

### T6. Parallel executor (module: server) [TDD] → AC-5–AC-8
- Files: modify `server/src/modules/reviews/run-executor.ts`.
- Change:
  - Replace the loop at `:111-149` with `await Promise.allSettled(jobs.map((job) => this.runJob(...)))`. `runJob` holds the existing per-agent log and try/catch body unchanged.
  - Diff and intent stay loaded once, before the fan-out (`:89-109`).
  - `failAll` is unchanged (AC-8).
  - Update the class doc comment to say agents run in parallel.
- Skills: onion-architecture, typescript-expert.
- Tests (test-writer, written first): `server/test/reviews-executor-parallel.test.ts`, with a real `RunBus` and a deferred-based fake `LLMProvider`:
  - all 3 agents call the LLM before any call resolves (AC-5);
  - `diffs.load` and `intent.forReview` are each called exactly once (AC-6);
  - one rejecting provider → that run is `failed` with its error, and the other two are `done` with findings (AC-7);
  - an empty diff or a throwing `load` → every run is failed with the same error and there are 0 LLM calls (AC-8);
  - exactly N LLM calls for N agents (NFR cost).

  Then re-run `reviews-service.test.ts` (fake-timer insight).
- Done when:
  - Both test files pass: `pnpm exec vitest run --exclude '**/*.it.test.ts'` (cwd server).

### T7. Multi-agent reads + estimates (module: server) → AC-12, AC-15–AC-21, AC-31, AC-32
- Files: new `server/src/modules/reviews/multi-agent.ts`; modify `routes.ts`.
- Change:
  - Use cases `listMultiAgentRuns`, `getMultiAgentRun` and `runEstimates`, each taking `(ports, workspaceId, …)`. A missing or foreign run raises `NotFoundError('Multi-agent run not found')`.
  - Pure helpers in the same file:
    - `toColumn`: status mapping and columns sorted A–Z;
    - `summarize`: status `running` if any child is running, else `done` (AC-17); `total_duration_ms` = max duration over finished children (null if none); `total_cost_usd` = sum of non-null costs (null if none) (AC-18); `failed_count`.
  - `groups = groupFindings(columns)`.
  - Routes:
    - `GET /multi-agent-runs` → `z.array(MultiAgentRunSummary)` (limit 10)
    - `GET /multi-agent-runs/:id` (`IdParams`) → `MultiAgentRun`
    - `GET /run-estimates` → `z.array(AgentEstimate)`
  - No model call anywhere.
- Skills: onion-architecture, fastify-best-practices, zod, typescript-expert.
- Tests (test-writer): `server/test/multi-agent-runs.it.test.ts` (`buildTestApp` + `MockLLMProvider`, `app.inject`):
  - POST with `agentIds` of 3 → wait for runs → GET detail has 3 columns A–Z, findings, groups and takes, with no LLM calls during reads;
  - a running child gives status `running`, and the totals rules hold;
  - a foreign workspace id → 404 (AC-20);
  - the list is 10 newest with the counts;
  - the children still appear in `/pulls/:id/runs` and `/pulls/:id/runs/active` (AC-12);
  - estimates average 20 runs and return nulls for unknown figures.
- Done when:
  - The IT passes: `pnpm exec vitest run .it.test` (cwd server, Docker).
  - Each new route has a `response` schema.
  - The layer check passes.

### T8. Learn + Turn into eval case (module: server) [TDD for hunk] → AC-33–AC-39
- Files: new `server/src/modules/reviews/diff-hunk.ts`, `finding-capture.ts`; modify `routes.ts`.
- Change:
  - `hunkForLine(raw, path, line): { text: string; whole: boolean } | null` (algorithm in *Decisions*).
  - `learnFromFinding(ports, ws, findingId)`:
    - `findingSource` → not found unless it is in the workspace (AC-39);
    - an existing learning → `{memory_id, created:false}` (AC-38);
    - else insert with scope `repo`, kind `learning`, `repo_id` = the PR's repo, content `"${title}\n\n${rationale}"`, and the sources from *Decisions*.
  - `evalCaseFromFinding(ports, ws, findingId)`:
    - follow the check order from *Decisions*;
    - the agent comes from `agents.getById`, and a missing one raises `agent_missing`;
    - the diff comes from `diffs.load(pull, repo)` via `pulls.getPull/getRepo`, and a throw raises `diff_unavailable`;
    - insert `owner_kind:'agent'`, `name: title`, `input_diff`, and an `expected_output` with severity, category, title, file, start_line, end_line, rationale and suggestion (`suggested_fix` → `suggestion` as stored).
  - Routes `POST /findings/:id/learn` and `/eval-case` (no body) return the T1 responses.
  - `DiffLoader` is shared with `createReviewService`. Nothing is logged except ids.
- Skills: onion-architecture, fastify-best-practices, zod, typescript-expert.
- Tests (test-writer):
  - `server/test/diff-hunk.test.ts` (first): picks the hunk containing the line; a line outside every hunk gives the whole file; an absent file gives null; a multi-file raw diff.
  - `server/test/finding-capture.it.test.ts`:
    - learn stores one memory row with the 4 sources, and a second call returns `created:false` with no new row;
    - eval-case works with the stored patch as the diff (MockGitClient fails), and dedupes;
    - an agent deleted → 422 `agent_missing`;
    - a PR with no patch for that file → 422 `diff_unavailable`;
    - both endpoints → 404 for a foreign finding;
    - 0 LLM calls.
- Done when:
  - Both tests pass.
  - The layer check passes.
  - `pnpm typecheck` and `pnpm exec tsc --noEmit -p tsconfig.test.json` (cwd server) pass.

### T9. Client promotions + FindingCard actions slot (module: client) → enables AC-79, AC-84, AC-101
- Files:
  - `git mv` `PR_DIR/RunTraceDrawer/` → `client/src/components/run-trace-drawer/` (keep `RunTraceDrawer.tsx`, `_components/`, tests, `index.ts`);
  - `PR_DIR/run-log.ts` and its test → `client/src/lib/run-log.ts` and `run-log.test.ts`;
  - update imports in `PrDetailView.tsx:17` and `RunStatus.tsx:9`;
  - modify `client/src/components/finding-card/FindingCard.tsx`.
  - `PR_DIR` = `client/src/app/repos/[repoId]/pulls/[number]/_components`.
- Change:
  - `FindingCard` gains an optional `extraActions?: React.ReactNode`, rendered after Dismiss.
  - The header gets `role="button"`, `tabIndex={0}`, `aria-expanded`, and an Enter/Space handler.
  - No other behaviour changes.
- Skills: frontend-ui-architecture, react-best-practices, typescript-expert.
- Tests (test-writer): new `client/src/components/finding-card/FindingCard.test.tsx` (keyboard expand shows the rationale and the extra actions; `aria-expanded` toggles). The moved tests must still pass.
- Done when:
  - No file imports `../run-log` or `../RunTraceDrawer`.
  - `pnpm typecheck`, `pnpm lint` and `pnpm test` (cwd client) pass.

### T10. Client hooks (module: client) → enables AC-47, AC-59, AC-70
- Files: new `client/src/lib/hooks/multi-agent.ts`; modify `client/src/lib/hooks/reviews.ts`.
- Change:
  - `multiAgentKeys {all, list(), detail(id), estimates()}` with `queryOptions`.
  - `useMultiAgentRuns()`.
  - `useMultiAgentRun(id)` with `refetchInterval: (q) => q.state.data?.status === 'running' ? 3000 : false`.
  - `useRunEstimates()`.
  - `useLearnFinding()` and `useFindingEvalCase()` with `meta: { errorToast: false }`.
  - `RunReviewInput` sends `agentIds` when it is non-empty; on success it also invalidates `multiAgentKeys.list()`.
- Skills: frontend-ui-architecture, typescript-expert.
- Tests (test-writer): `client/src/lib/hooks/multi-agent.test.tsx` (mock `@/lib/api`): polling continues while `running` and stops at `done`; `useRunReview` posts `agentIds`.
- Done when: `pnpm typecheck`, `pnpm lint` and `pnpm test` (cwd client) pass.

### T11. i18n + sidebar item (module: client) → AC-51, AC-100
- Files: modify `client/messages/en/runs.json`, `client/src/vendor/ui/nav.ts`.
- Change:
  - Add `runs.multiAgent.*` for every string in T12–T15, including "parallel", "did not flag", "no result", "Show only conflicts", "Learned", "Eval case added", the error reasons, "Multi-agent run not found", "Pick a pull request first", "No pull requests in this repository", "Updates as agents finish", "No findings to compare." and `unknownAgent`.
  - Update `page.meta` and `conflicts.empty`.
  - Append the `GLOBAL` group with `{ key: "multi-agent", label: "Multi-Agent Review", icon: "Users", href: "/multi-agent-review" }`.
- Skills: frontend-ui-architecture.
- Tests (test-writer): extend `client/src/components/app-shell/helpers.test.ts` so `/multi-agent-review` and `/multi-agent-review/abc` map to `multi-agent`.
- Done when:
  - No hard-coded English remains in T12–T15 components (grep in review).
  - `pnpm test` (cwd client) passes.

### T12. PR-page agent picker (module: client) → AC-41–AC-50, AC-104
- Files: modify `PR_DIR/RunReviewDropdown/RunReviewDropdown.tsx`, `constants.ts`; new `PR_DIR/RunReviewDropdown/AgentPickerPanel.tsx`, `helpers.ts`.
- Change:
  - The trigger `Button` toggles a panel (outside-click and Escape close it). Opening sets `checked` to the enabled agent ids inside the open handler (AC-42).
  - Rows use `Checkbox`, the name and the estimate (`useFormat().seconds(avg_duration_ms)` or "—").
  - "Clear" empties the selection (AC-43).
  - A pure `primaryLabel(count)` gives the button label: 0 → disabled, 1 → "Run review", ≥2 → "Run multi-agent review (N)" (AC-44–46).
  - With 1 checked: call `onRunStart`, then `mutateAsync({prId, agentId})`, then `onRunsStarted` (AC-104).
  - With ≥2 checked: `mutateAsync({prId, agentIds})`, then `router.push('/multi-agent-review/' + multi_agent_run_id)` (AC-47).
  - The button is disabled while the request is pending (AC-49). On error the panel and selection stay, and the global toast shows the error (AC-50).
  - Keep the "Configure agents…" link to `/agents` (AC-48) and the merged warning.
- Skills: frontend-ui-architecture, react-best-practices, typescript-expert.
- Tests (test-writer): rewrite `PR_DIR/RunReviewDropdown/RunReviewDropdown.test.tsx`:
  - pre-check and Clear;
  - the label for 0, 1 and 2 checked;
  - 2 agents → request with `agentIds` and navigation;
  - 1 agent → `agentId` and `onRunStart`;
  - a failed request keeps the selection.
- Done when: `pnpm typecheck`, `pnpm lint` and `pnpm test` (cwd client) pass.

### T13. Multi-Agent Review page: recent runs + Configure run (module: client) → AC-52–AC-65, AC-97, AC-99
- Files:
  - new `client/src/app/multi-agent-review/page.tsx` (thin, `<Suspense>`)
  - `_components/MultiAgentReviewView/{MultiAgentReviewView.tsx,index.ts}`
  - `_components/MultiAgentReviewView/_components/RecentRuns/`
  - `_components/MultiAgentReviewView/_components/ConfigureRunForm/{ConfigureRunForm.tsx,helpers.ts,constants.ts}`
- Change:
  - Show the form when `?configure=1` is set or the list is empty; otherwise show the list and "New run" (sets `?configure=1`) (AC-52, AC-63, AC-65).
  - Recent rows show #, title, agent count, start time (next-intl formatter), status ("running", "done", or "done · N failed"), total time and cost, and link to the results page (AC-64).
  - Step 1 is a `SelectInput` over `usePulls(useActiveRepo().repoId)` with `page.prItem` labels. An empty list shows the empty text and a link to `/repos/:repoId/pulls` (AC-53, AC-60).
  - Step 2 shows the "Pick a pull request first" empty state until a PR is picked (AC-54).
  - Agent cards come from `useAgents()` with Checkbox, name, description (if any) and estimate "time · cost". They start unchecked; "Select all" checks every card (AC-55, AC-56). Checked cards get a border from `AGENT_PALETTE[index % n]` (AC-62). No agents → an empty state linking to `/agents` (AC-61).
  - Pure `combinedEstimate(checked, estimates)` = max time and sum of cost over agents that have the figure, shown as "≈ … · … · parallel" (AC-58).
  - The run button is enabled only with a PR and ≥2 agents; it posts `agentIds` and navigates (AC-57, AC-59).
  - Pre-fill from `?pr&agents`, only when the PR is in the active repo (AC-68).
  - Skeletons while loading; `ErrorState` with retry (AC-97, AC-99).
- Skills: frontend-ui-architecture, react-best-practices, next-best-practices, typescript-expert.
- Tests (test-writer):
  - `MultiAgentReviewView.test.tsx`: list vs form; New run; pick PR → cards; Select all → button enabled and the request is sent; no PRs and no agents empty states; error retry.
  - `ConfigureRunForm/helpers.test.ts`: `combinedEstimate`.
- Done when: `pnpm typecheck`, `pnpm lint` and `pnpm test` (cwd client) pass.

### T14. Results page: header, views, columns, tabs (module: client) → AC-40, AC-66–AC-88, AC-97–AC-99, AC-101, AC-102
- Files:
  - new `client/src/app/multi-agent-review/[runId]/page.tsx` (async `params`, `<Suspense>`)
  - `_components/MultiAgentRunView/{MultiAgentRunView.tsx,helpers.ts,constants.ts,index.ts}`
  - `_components/MultiAgentRunView/_components/{RunHeader,AgentColumns,AgentTabs,ColumnStatus,FindingCaptureActions}/`
- Change:
  - `AppShell crumb` = [Multi-Agent Review → `/multi-agent-review`, `#<n>`].
  - Header: title, "N selected agents · parallel", PR #/title, totals (`page.meta`), and a "Configure run" link to `/multi-agent-review?configure=1&pr=..&agents=..` (AC-67, AC-68).
  - The Columns | Tabs switch is a pair of `Chip`s (aria-pressed) bound to `?view`, Columns by default (AC-69).
  - Data comes from `useMultiAgentRun` (3 s polling, AC-70).
  - A not-found `ApiError` (status 404) shows the "not found" state with a link (AC-98). Other errors show `ErrorState` with retry (AC-99).
  - Columns view (AC-71–80):
    - a horizontal scroll row of fixed-width cards;
    - header: name, `seconds`/`cost`, and `CircularScore` when `score != null`;
    - body: `ColumnStatus` for running (elapsed time and `LiveLogStream` fed by `useRunEvents([runId])` + `eventsToLog`, only for ids in `liveLogRunIds(columns, 4)`), or for failed/cancelled (status and error, no findings);
    - done columns list compact cards sorted by `sortFindings` (severity via `severityRank`, then file, then line), each with `SeverityBadge` (text and colour, AC-102), title and mono `file:line`; "No findings" when there are none;
    - footer: "View trace" (sets `?trace`) and the findings count.
  - `RunTraceDrawer` from `@/components/run-trace-drawer` opens with `running` = the column is running (AC-79).
  - Tabs view (AC-81–88):
    - page-local `role="tablist"` buttons with `aria-selected`, in the same order, labelled name · score, first tab selected;
    - summary card: ring, name, summary, View trace, time, cost;
    - the list uses `FindingCard` with `extraActions={<FindingCaptureActions/>}`, collapsed, sorted;
    - Accept/Dismiss go through `useFindingAction` and then `refetch` (AC-40, AC-85);
    - Learn/Eval use the T10 mutations. Success shows "Learned"/"Eval case added", disabled, with local per-finding state until reload (AC-86). Failure shows the `ApiError.code` text (`diff_unavailable`/`agent_missing`/generic) and the button stays enabled (AC-87);
    - running, failed and cancelled tabs reuse `ColumnStatus` (AC-88).
- Skills: frontend-ui-architecture, react-best-practices, next-best-practices, typescript-expert.
- Tests (test-writer):
  - `MultiAgentRunView.test.tsx` (mock `@/lib/hooks/multi-agent`, `@/lib/hooks/reviews`):
    - columns ordered with findings sorted;
    - a failed column shows the error;
    - switch to Tabs, expand a finding, Learn → "Learned" disabled; eval-case `agent_missing` → reason shown;
    - not-found state.
  - `helpers.test.ts`: `sortFindings`; `liveLogRunIds` caps at 4 in display order.
- Done when: `pnpm typecheck`, `pnpm lint` and `pnpm test` (cwd client) pass.

### T15. Where agents disagree (module: client) → AC-89–AC-96, AC-102
- Files: new `[runId]/_components/MultiAgentRunView/_components/DisagreementsSection/{DisagreementsSection.tsx,helpers.ts,index.ts}`; render it in both views.
- Change:
  - A section title and a `Toggle` labelled "Show only conflicts", off by default.
  - `visibleGroups(groups, onlyConflicts)`.
  - Each card header shows mono `file:line` and the title. It is an `aria-expanded` button that lists the members (agent name, severity, title, `file:line`, looked up from columns) (AC-93).
  - Cells, one per take: agent name and either `SeverityBadge` plus the note, "did not flag" or "no result" (AC-91, AC-102).
  - Empty states: no findings in any column → "No findings to compare." (AC-95); conflicts only and none → "All agents agree." (AC-94).
  - Any column running → "Updates as agents finish" (AC-96).
- Skills: frontend-ui-architecture, react-best-practices, typescript-expert.
- Tests (test-writer): `DisagreementsSection.test.tsx`: cells per take; the toggle hides agreeing groups; "All agents agree."; "No findings to compare."; expanding shows the originals.
- Done when: `pnpm typecheck`, `pnpm lint` and `pnpm test` (cwd client) pass.

### T16. Seed a multi-agent run on PR #485 (module: server) → enables T17
- Files: new `server/src/db/seed-multi-agent.ts`; modify `server/src/db/seed.ts` to call it after the agents, following the `seed-smart-diff.ts` pattern.
- Change:
  - Idempotent, keyed on the PR number.
  - Creates PR #485 "Cache tenant limits in Redis" in `acme/payments-api`, plus one `multi_agent_runs` row.
  - Three `done` `agent_runs` (General, Performance, Security) with `multi_agent_run_id`, duration, cost and score, each with a `kind='review'` review and findings. Two agents flag the same place with the same severity and category (an agreeing group). One location is flagged CRITICAL by Security and WARNING by Performance (a conflict). General flags a lone SUGGESTION.
  - These runs also give the picker real estimates.
- Skills: drizzle-orm-patterns, typescript-expert.
- Tests: none new. T17 exercises it.
- Done when:
  - `pnpm db:seed` run twice on a fresh DB leaves exactly one #485 multi-agent run.
  - `pnpm typecheck` (cwd server) passes.

### T17. e2e flow 15 (module: e2e) → AC-51, AC-52–57, AC-63, AC-64, AC-67, AC-69, AC-71, AC-76, AC-81, AC-89, AC-92
- Files: new `e2e/specs/15-multi-agent-review.flow.json` (test-writer).
- Steps:
  - `wait 25000` (rate-limit stopgap).
  - Open `{BASE}/`, then click sidebar "Multi-Agent Review" → `--url /multi-agent-review` → wait for the #485 row → click it.
  - Results:
    - wait for the "Multi-Agent Review" title and "3 agents · parallel";
    - one `eval` returns the column names joined (General, Performance, Security order);
    - wait for "Where agents disagree";
    - toggle "Show only conflicts" → an `eval` counts the group cards;
    - click "Tabs" → URL contains `view=tabs`.
  - Back: "New run" → Configure form; pick #485 → "Select all" → the button "Run multi-agent review (4)" is enabled. **Do not click it** (no LLM).
- Done when:
  - `npm run typecheck` (cwd e2e) passes.
  - `E2E_PG_CONTAINER=devdigest-e2e-mar E2E_PG_PORT=5441 E2E_API_PORT=3111 E2E_WEB_PORT=3110 ./scripts/e2e.sh` passes all flows 01–15.

### T18. Verify → all ACs
- Agent: `plan-verifier` (read-only), after implementer and architecture-reviewer.
- Input: this plan, the spec, the branch `feat/multi-agent-review`.
- Done when:
  - Every task's *Done when* and every P1/P2 AC is **Met** with evidence.
  - The matrix below has a task and a test for each P1/P2 AC, and a commit or `uncommitted` (implementer doesn't commit; the main session does, when asked).
  - AC-103 (P3) is reported as *Not planned*.

## Traceability matrix          (commit column: sha, or `uncommitted` until the main session commits)
| AC | Priority | Tasks | Tests | Commit |
|---|---|---|---|---|
| AC-1, AC-2, AC-3, AC-4 | P1 | T1, T2, T5 | reviews-run-request.test.ts, multi-agent-runs.it.test.ts | — |
| AC-5, AC-6, AC-7, AC-8 | P1 | T6 | reviews-executor-parallel.test.ts | — |
| AC-9, AC-10, AC-11 | P2 | T1, T5 | multi-agent-contracts.test.ts, reviews-run-request.test.ts | — |
| AC-12 | P1 | T7 | multi-agent-runs.it.test.ts | — |
| AC-13, AC-14 | P2 | T2 | multi-agent-schema.it.test.ts | — |
| AC-15, AC-16, AC-17, AC-19, AC-20 | P1 | T1, T3, T7 | multi-agent-runs.it.test.ts, multi-agent-repo.it.test.ts | — |
| AC-18, AC-21 | P2 | T1, T7 | multi-agent-runs.it.test.ts, multi-agent-contracts.test.ts | — |
| AC-22 … AC-29 | P1 | T4 | multi-agent-grouping.test.ts | — |
| AC-30 | P2 | T4 | multi-agent-grouping.test.ts | — |
| AC-31 | P1 | T3, T7 | multi-agent-repo.it.test.ts, multi-agent-runs.it.test.ts | — |
| AC-32 | P2 | T3, T7 | multi-agent-repo.it.test.ts | — |
| AC-33, AC-34, AC-39 | P1 | T8 | finding-capture.it.test.ts, diff-hunk.test.ts | — |
| AC-35, AC-36, AC-37, AC-38 | P2 | T8 | diff-hunk.test.ts, finding-capture.it.test.ts | — |
| AC-40 | P1 | T14 | MultiAgentRunView.test.tsx | — |
| AC-41, AC-43, AC-44, AC-46, AC-47 | P1 | T12 | RunReviewDropdown.test.tsx | — |
| AC-42, AC-45, AC-48, AC-49, AC-50, AC-104 | P2 | T12 | RunReviewDropdown.test.tsx | — |
| AC-51 | P1 | T11, T17 | helpers.test.ts (app-shell), 15-multi-agent-review.flow.json | — |
| AC-52, AC-53, AC-54, AC-55, AC-57, AC-59, AC-63, AC-64, AC-65 | P1 | T13, T17 | MultiAgentReviewView.test.tsx, flow 15 | — |
| AC-56, AC-58, AC-60, AC-61 | P2 | T13 | MultiAgentReviewView.test.tsx, ConfigureRunForm/helpers.test.ts | — |
| AC-62 | P3 | T13 | MultiAgentReviewView.test.tsx | — |
| AC-66, AC-67, AC-69, AC-70, AC-71, AC-72, AC-73, AC-75, AC-76, AC-78, AC-79 | P1 | T10, T14, T17 | MultiAgentRunView.test.tsx, multi-agent.test.tsx, flow 15 | — |
| AC-68, AC-74, AC-77, AC-80 | P2 | T13, T14 | MultiAgentRunView.test.tsx, MultiAgentRunView/helpers.test.ts | — |
| AC-81, AC-82, AC-83, AC-84, AC-85, AC-86 | P1 | T9, T14 | MultiAgentRunView.test.tsx, FindingCard.test.tsx | — |
| AC-87, AC-88 | P2 | T14 | MultiAgentRunView.test.tsx | — |
| AC-89, AC-90, AC-91, AC-92, AC-93 | P1 | T15, T17 | DisagreementsSection.test.tsx, flow 15 | — |
| AC-94, AC-95, AC-96 | P2 | T15 | DisagreementsSection.test.tsx | — |
| AC-98 | P1 | T14 | MultiAgentRunView.test.tsx | — |
| AC-97, AC-99, AC-100, AC-101, AC-102 | P2 | T9, T11, T13–T15 | MultiAgentReviewView.test.tsx, MultiAgentRunView.test.tsx, FindingCard.test.tsx | — |
| AC-103 | P3 | Not planned | — | — |

## Verification
1. server (cwd `server/`):
   - `pnpm install`
   - `pnpm db:migrate`
   - `pnpm typecheck`
   - `pnpm exec tsc --noEmit -p tsconfig.test.json`
   - `pnpm exec vitest run --exclude '**/*.it.test.ts'`
   - `pnpm exec depcruise src ../reviewer-core/src --config ../.claude/skills/onion-architecture/assets/depcruise.cjs --ignore-known ../.claude/skills/onion-architecture/assets/known-violations.json` (needs `npm ci` in `reviewer-core/`)
   - `pnpm exec vitest run .it.test` (Docker)
2. contracts: `diff -r server/src/vendor/shared client/src/vendor/shared` (empty output).
3. client (cwd `client/`): `pnpm typecheck` · `pnpm lint` · `pnpm test`.
4. e2e: `cd e2e && npm run typecheck`, then from the repo root `E2E_PG_CONTAINER=devdigest-e2e-mar E2E_PG_PORT=5441 E2E_API_PORT=3111 E2E_WEB_PORT=3110 ./scripts/e2e.sh`.

## Out of scope / for reviewers
- Out of scope:
  - every Non-goal of the spec;
  - the kit `Tabs`/`Dropdown` changes (R2);
  - dedupe columns (R1);
  - a concurrency limit (R3);
  - MCP exposure;
  - AC-103.
- Architecture review hotspots (architecture-reviewer):
  - two new ports in `reviews/ports.ts`, and `ReviewRepository` now implementing six ports;
  - a reviews-module repository writing `memory`/`eval_cases`, which have no module of their own;
  - use-case functions wired in `routes.ts` from `container.reviewRepo`;
  - the `Promise.allSettled` fan-out and DB pool pressure;
  - the `RunTraceDrawer`/`run-log` promotion and the new `src/app/multi-agent-review` tree;
  - the `FindingCard` API change (`extraActions`, keyboard header).
- Security review hotspots:
  - `agentIds` validation: all-or-nothing, max 20, workspace check;
  - workspace checks on `/multi-agent-runs/:id` and `/findings/:id/{learn,eval-case}`;
  - jsonb containment queries built with Drizzle `sql` (parameters, no string concat);
  - model-written finding text stored in memory and eval cases (future prompt injection if fed to prompts);
  - eval-case diff loading triggers a git fetch;
  - no model text or keys in the new routes' logs.

## Risks & open questions
- Concurrent transactions: up to 20 per request, with `markReviewed` updating the same PR row in each. Short row-lock waits and pool queuing (max 10) are possible. Mitigation: transactions are small; R3 if it shows up.
- The existing `reviews-service.test.ts` may assume sequential order or fake-timer tick counts. The test-writer re-runs it in T6 and adapts the expectations, not production code.
- Two concurrent Learn/eval requests could duplicate a record (no unique key). The UI disables the button in flight. R1 closes the gap.
- The e2e rate limit (120/min) is nearly used up by flows 01–14. Flow 15 uses the `wait 25000` stopgap; if it still trips, raise this with the user (changing `server/src/app.ts` limits is out of scope).
- `FindingCard` gets `role="button"` on its header. Existing e2e flows that use `find role button --name "Accept"` must still match uniquely; the test-writer checks flows 04/12 in T17.
- PR #485 is new seed data. No existing flow counts PR rows (checked `e2e/specs/*`), but local dev DBs gain one PR after `pnpm db:seed`.
- NFR "Measurement" is manual. Human action, after S1: run PR #482 with 1 agent and with 3 agents using the real OpenRouter key, and record tokens, cost and wall clock in the PR description.

## Wrap-up
- Docs (doc-writer):
  - a `server/docs` page on multi-agent runs (request precedence, parallel executor, grouping rule, estimates, learn and eval-case);
  - a `client/docs` page on the Multi-Agent Review routes;
  - an ADR on "derived parent status, nullable child link (SET NULL)".
- `/engineering-insights wrap-up` (main session) · spec Status → implemented (set by the user).

## G3 decisions (orchestrator, 2026-12-18 — autonomous run, no human at the gate)
- R1 rejected: `knowledge.ts` / `eval.ts` are outside this feature's file ownership; jsonb-lookup dedupe is enough for a single-user local studio.
- R2 rejected: `client/src/vendor/ui/**` (except `nav.ts`) is outside the ownership list; page-local tab buttons with ARIA roles as T15 says.
- R3 rejected: contradicts D2 (no limiter); real runs use ≤ 4 agents, well under the pool of 10.
- Plan approved as written otherwise.
