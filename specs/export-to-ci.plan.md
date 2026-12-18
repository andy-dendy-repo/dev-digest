# Export to CI: implementation plan
Spec: specs/export-to-ci.md · SPEC-04 · Spec status: approved · Affected modules: server, client, agent-runner, shared contracts (`eval-ci`), e2e

## Questions for the user
Q1. Execution mode: a) single-agent (one `implementer` per slice, `test-writer` right after it in the same slice, then `architecture-reviewer` and `plan-verifier` for that slice) or b) multi-agent. Recommended: **a**. The product owner already chose it, and S2 and S3 depend on S1's contracts.
Q2. Tooling for `agent-runner/`. `guard.mjs:19` `MODULES` and the `test-paths` profile (`guard.mjs:267-278`) leave out `agent-runner`, so `test-writer`, `plan-verifier` and `architecture-reviewer` can neither `cd` there nor write `agent-runner/src/*.test.ts`. a) Before S1, the main session (with your approval) adds `"agent-runner"` to `MODULES` and `"agent-runner/src/**/*.test.ts"` to `test-paths` (root INSIGHTS 2026-12-03). b) The main session writes T3's tests itself. Recommended: **a**. T3 assumes it.
Q3. Manifest file format. The server has no YAML dependency and may not add one, yet AC-60 requires parsing an edited manifest on the server. a) Write the manifest as pretty-printed JSON inside `.devdigest/agents/<slug>.yaml`. JSON is valid YAML 1.2, so the runner's `yaml.parse` reads it. Edits are parsed with `JSON.parse` + strict `AgentManifest`; a non-JSON edit gets a validation error saying "keep the manifest in JSON form". b) Write a parser in the server for a limited YAML subset. Recommended: **a**. The tasks assume it.
Q4. The spec leaves workflow-run conclusions other than `success`/`failure`/`skipped`/`cancelled` open (`timed_out`, `startup_failure`, `neutral`, `action_required`, `stale`). a) Ignore them like `skipped`: not recorded, not rejected. b) Treat `timed_out` and `startup_failure` as `failure`. Recommended: **a**, because it adds no behaviour the spec doesn't name. T7 assumes it.
Q5. Under AC-89, CI agent runs are linked to a studio PR when one exists. They will then show in that PR's run history (`run.repo.ts:41-77`) and count toward the PR list COST column (`costByPull`, `run.repo.ts:189-205`). The boundary forbids filtering in `server/src/modules/reviews/**`. a) Accept this for now and do R1 later. b) Send AC-89 back to spec-creator. Recommended: **a**.

## Recommendations                 (proposals; not in the tasks until accepted)
- R1. Follow-up PR after the Multi-Agent Review session merges: filter on `source = 'local'` in `listRunsForPull`, `activeRunsForPull` and `costByPull`, or expose `source` in `RunSummary`. Why: CI runs would otherwise mix into PR views. Cost: S, outside B's boundary. Affects AC-89 and the Q5 risk. Needs user decision.
- R2. Add an `agent-runner` CI workflow (typecheck · test · build) and a `skill-map.json` route for `agent-runner/**`. Why: today nothing in CI covers `agent-runner/` (`.github/workflows/*` has no filter for it) and pr-self-review skips it. Cost: S. Affects T3. Needs user decision (`.github/` and `.claude/` are outside the implementer's scope).
- R3. For spec-creator: the install PR's own `pull_request` run checks out a base that has no `.devdigest/runner`, so it fails and is ingested as `failed` (AC-90). Consider documenting this or adding a "base has no runner → skip" rule. Cost: S. Affects AC-67 and AC-90. Needs user decision.

## Context
Today an agent runs only from the studio, while the CI runner already exists. This feature ships one agent to one repository as a PR and pulls verified run artifacts back.

What exists already:
- **Contracts and tables are in place but unused.**
  - Contracts in `server/src/vendor/shared/contracts/eval-ci.ts`: `CiFile` :137-142, `AgentManifest` :152-168, `CiExportInput` :174-185, `CiInstallation` :188-195, `CiExport` :198-203, `CiRun` :209-222, `CiResultArtifact` :228-239.
  - Tables in `server/src/db/schema/ci.ts:4-26`. Agent delete cascades to installations; `ci_runs.ci_installation_id` is set null.
  - Nothing reads or writes them: no repository, seed or test.
- **GitHub port.** `GitHubClient` (`vendor/shared/adapters.ts:177-216`) already has:
  - `commitFiles` (:195): one commit, creates the branch from `base` or commits on top of it;
  - `findOpenPr` (:197) and `openPullRequest` (:189), with no callers yet.
  - Octokit uses the `call(withRetry)` + `withTimeout(TIMEOUT=30_000)` pattern (`adapters/github/octokit.ts:25,55-57`).
  - `commitFiles` (:287-353) treats *any* `getRef` error as "branch missing" (:301-308) and updates with `force:true` (:332-339).
  - Errors become `ExternalServiceError` with `details.status` (`adapters/github/errors.ts:12-28`).
  - The mock is at `adapters/mocks.ts:134-151,239-252`. Missing: repos.get, secrets, workflow runs, artifacts, binary download.
- **Reusable ports through container getters** (`platform/container.ts:171-196`):
  - `AgentsPort.getById` (`agents/ports.ts:52`, returns the snake_case `Agent` DTO);
  - `SkillsPort.effectiveForAgent` (`skills/ports.ts:56`, enabled + ordered, `Skill.body`);
  - `ReposPort.findByFullName` (`repos/ports.ts:34`);
  - `PullsPort.findByNumber` (`pulls/ports.ts:73`).
  - Precedent for another module's routes building a service: `polling/routes.ts:6,20-26`. Workspace comes from `getContext` (`_shared/context.ts:14-23`).
- **`agent_runs`** (`db/schema/runs.ts:9-47`) already allows `source='ci'` and a null `pr_id`. The only insert is `run.repo.ts:138-161`. The boot reaper flips every `status='running'` row (`run.repo.ts:126-133`, called at `app.ts:88`). All `RunSummary` fields are nullable (`contracts/trace.ts:121-144`).
- **Memory:** table `memory` (`db/schema/knowledge.ts:8-29`, `kind`/`scope`/`repo_id`/`content`/`created_at`). No query reads it yet.
- **Runner** (`agent-runner/`, pnpm, ncc bundle `dist/index.js`):
  - the artifact is built at `run.ts:155-162` → `artifact.ts:32-54`;
  - `runCi` gets `env: CiEnv` injected (`run.ts:39-61`, `context.ts:16-21`);
  - the event is parsed at `context.ts:34-58`, without `head.sha`;
  - exactly one manifest, checked strictly (`manifest.ts:19,22-42`); skill slug `^[A-Za-z0-9][A-Za-z0-9._-]*$` (`skills.ts:14`); provider must be openrouter (`run.ts:98`).
- **Client:**
  - tabs come from `?tab=` (`AgentDetailView.tsx:19,26-31`; `VALID_TABS` `AgentDetailView/helpers.ts:2`; `TABS` `AgentEditor/constants.ts:11-15`; ternary at `AgentEditor.tsx:22-33`);
  - the `ci_fail_on` select is in `ConfigTab.tsx:109-115` with `CI_FAIL_ON_VALUES` (`ConfigTab/constants.ts:10`) via `useUpdateAgent` (`lib/hooks/agents.ts:86-95`);
  - `ExportWizardSteps({step,labels})` is at `vendor/ui/ExportWizardSteps.tsx:6`;
  - the `ci.json` catalog exists (groups `runs`, `exportWizard`, `ciTab`), but `ci` is missing from `CLIENT_NAMESPACES` (`i18n/client-messages.ts:10`);
  - `activeKeyFor` already maps `/ci-runs` (`app-shell/helpers.ts:38`) and `shell.json` already has `nav.ci-runs`;
  - `NAV` groups are at `vendor/ui/nav.ts:21-35`;
  - the list-page pattern is `PullsListView.tsx:62-76,97-117` (Skeleton / ErrorState role=alert / EmptyState);
  - `Modal` is at `kit/Modal.tsx:5-17`;
  - `api.ts` is JSON-only and the client has no download helper.

## Decisions
- **Module `server/src/modules/ci/`.** Files and rings:
  - `domain.ts`: constants and pure types;
  - `zip.ts`: pure; `node:zlib` is allowed, since `depcruise.cjs:35` lists only I/O builtins;
  - `generate.ts`: pure generator;
  - `ingest.ts`: pure verification;
  - `ports.ts`, `service.ts` (`CiService`: preview, export, zip, update, overview) and `ingest-service.ts` (`CiIngestService`: refresh, list);
  - `repository.ts`, `routes.ts`.
  - Rejected: putting the pure code in `adapters/`, which would make the core depend on infra.
- **Runner bundle access.**
  - Port `RunnerBundleSource { read(): Promise<string | null> }` in `ci/ports.ts`.
  - Adapter `server/src/adapters/runner-bundle/fs-runner-bundle.ts`: `null` on ENOENT.
  - Config `agentRunnerBundlePath` reads env `AGENT_RUNNER_BUNDLE`. The default is resolved from `import.meta.url` in `config.ts` to `<repo>/agent-runner/dist/index.js` (precedent `platform/prompts.ts:20`); a relative override resolves from `cwd`, as `DEVDIGEST_CLONE_DIR` does (`config.ts:87-89`).
  - Rejected: a `cwd`-relative default, which breaks when the server starts from a different directory.
- **GitHub port additions** (`adapters.ts`), with domain types only:
  - `getRepository(repo) → { id: number; fullName: string; defaultBranch: string }`
  - `actionsSecretStatus(repo, name) → 'set' | 'not_set' | 'unknown'`: 200 → set, 404 → not_set, else unknown
  - `listWorkflowRuns(repo, workflowFile, { event: 'pull_request'; status: 'completed'; perPage: number }) → WorkflowRunSummary[]`. Fields: `{ id, headSha, conclusion, htmlUrl, prNumbers: number[], repositoryFullName, startedAt }`.
  - `listRunArtifacts(repo, runId) → { id, name, sizeInBytes, expired }[]`
  - `downloadArtifact(repo, artifactId, maxBytes) → Uint8Array`. It rejects when the body exceeds `maxBytes`.
  - `commitFiles` is fixed so that only a 404 on `getRef(branch)` counts as a missing branch. Why: AC-43/AC-48, because a 403 must surface and must not fall back to base.
- **Export flow.**
  - Steps: `getRepository` (403/404 → `NotFoundError` naming the repo, AC-50) → `commitFiles({ branch: 'devdigest/ci', base: defaultBranch })` → `findOpenPr` → else `openPullRequest` → upsert the installation.
  - Commit failures with status 403/404, or 422 whose message contains "workflow", are rethrown as `ExternalServiceError` with the AC-48 text.
  - The branch name is a constant; no input can choose it (AC-43).
- **Generator** (`generate.ts`, pure; inputs are agent DTO, skills, learnings, slug, triggers, post_as, bundle):
  - `slugify(name)`: lowercase; runs of chars outside `[a-z0-9._-]` → `-`; trim leading non-alphanumeric and trailing `-`; empty → `agent`/`skill`.
  - The manifest is `JSON.stringify(manifest, null, 2) + '\n'` with a fixed key order (Q3).
  - The workflow is a fixed template (below). Triggers are deduped and put in canonical order, which gives AC-73.
  - `memory.jsonl`: one `{"content","confidence","created_at"}` per learning, ordered `created_at, id`.
  - Runner package file: `{"type":"module"}`.
  - File order follows AC-23.
  - `validateEdits(files, editablePaths)`: unknown path → `ValidationError` naming it (AC-59); manifest edit → `JSON.parse` + `AgentManifest.strict()` + provider check (AC-60).
- **Workflow template.**
  - Header: `# devdigest-workflow-version: 1`, then `name: DevDigest review`.
  - Trigger: `on: pull_request: types: [...]`. Permissions: `permissions: contents: read, pull-requests: write` only.
  - One job, `devdigest-review` (with `name: devdigest-review`), guarded by `if: github.event.pull_request.head.repo.full_name == github.repository`, on `runs-on: ubuntu-latest`.
  - Steps:
    1. `actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1` with `ref: ${{ github.event.pull_request.base.sha }}`, `path: .devdigest-base`, `persist-credentials: false`.
    2. `actions/setup-node@8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce # v7.2.0` with `node-version: '22'`.
    3. `run: node .devdigest-base/.devdigest/runner/index.js` with `env` `OPENROUTER_API_KEY`/`GITHUB_TOKEN` from `secrets.*`, `DEVDIGEST_POST_AS: <enum literal>`, `DEVDIGEST_DIR: ${{ github.workspace }}/.devdigest-base/.devdigest`, `PR_NUMBER: ${{ github.event.pull_request.number }}`.
    4. `actions/upload-artifact@cf430e030ddbb5b0abf93d22962f4752f3646cd9 # v7.0.2` with `if: always()`, `name: devdigest-result`, `path: devdigest-result.json`, `if-no-files-found: ignore`.
  - No `${{ }}` appears inside a `run:` script.
- **Ingest verification** (`ingest.ts`, pure). `classifyRun(run, artifactOutcome, installation, agentName)` returns `ignore | reject(reason) | record(CiRunDraft)`:
  - **Ignore:** conclusions `skipped`/`cancelled` and every conclusion other than success/failure (Q4).
  - **No artifact:** with `failure` → record verdict `failed`, taking repo and PR from `run.repositoryFullName` / `prNumbers[0]`; if there is no PR number → `pr_mismatch`. With `success` → `invalid_artifact`.
  - **Artifact:** expired, too large, bad zip or bad schema → `invalid_artifact`. Then check, in this order: `missing_identity`, `repository_mismatch` (case-insensitive name, or `repository_id` ≠ `installation.repo_github_id`), `pr_mismatch`, `run_mismatch`, `agent_mismatch`.
  - **Verdict** follows AC-91. Duration comes from the artifact; for `failed` it is null. `ran_at = run.startedAt`.
- **Zip** (`zip.ts`, pure):
  - `writeZip(files)`: STORE entries and a TS CRC-32 table (no reliance on `zlib.crc32`).
  - `readSingleEntry(bytes, { maxArchive: 1 MiB, maxEntry: 256 KiB, name: 'devdigest-result.json' })`: parses the central directory and rejects ≠1 entry, a wrong name, a declared size over the cap or an unknown method. Inflate uses `inflateRawSync(..., { maxOutputLength: maxEntry })`. Nothing is written to disk.
- **Persistence.** `recordRun` runs one transaction:
  1. `INSERT ci_runs … ON CONFLICT (github_run_id) DO NOTHING RETURNING id`; no row → `'known'`.
  2. Insert the `agent_runs` row (`source='ci'`, status `done` or `failed`, never `running`, because of the reaper; `provider='openrouter'`, `model=null`).
  3. Update `ci_runs.agent_run_id`.

  Rejected: dedupe in application code, which races on concurrent refreshes (AC-92).
- **Refresh errors.** A GitHub error inside one installation stops that installation only: `failed[]` gets `{repo, message}` and nothing is stored as last-ingested. A 404 from `listWorkflowRuns` (workflow not merged yet) counts as zero runs, not as a failure.
- **Routes.** All agent routes use `:id` (server INSIGHTS 2026-12-03). The routes that accept `files` get `bodyLimit: 4 MiB`. Zip replies `application/zip` with `content-disposition: attachment; filename="devdigest-ci-<name>.zip"`. Response files keep the runner entry as `{ bundled: true, size_bytes, contents: '' }`.
- **Client placement.**
  - The wizard is route-level: `app/agents/[id]/_components/ExportWizard/` with steps in `_components/{TargetStep,PreviewStep,ConfigureStep,InstallStep}`, which keeps nesting at 2 or fewer levels. CiTab sub-parts are sibling files.
  - Components shared by the CI tab and CI Runs (2 routes) are promoted to `src/components/ci-verdict/` and `src/components/github-link/`.
  - Preview requests run from event handlers (Continue from Target, Back from Configure) through a mutation, not an effect. Edits live in wizard state keyed by path, so they survive regeneration.
  - `CI_FAIL_ON_VALUES` moves to `AgentEditor/constants.ts`, because the tab now has a second consumer.

## Constraints
- Not a monorepo: `server/` and `client/` use pnpm; `agent-runner/` uses pnpm; `reviewer-core/`, `mcp/` and `e2e/` use npm. `reviewer-core/` and `mcp/` are unchanged; mcp has no CI contracts.
- `@devdigest/shared` is edited in `server/src/vendor/shared`, then `rsync -a --delete server/src/vendor/shared/ client/src/vendor/shared/`. The client only uses `import type` (client INSIGHTS 2026-11-27); the repo regex is copied client-side. agent-runner resolves shared from the server copy, so no sync is needed there.
- No new dependency in server or client; `server/package.json` and `client/package.json` are skip-worktree. Exactly one migration, generated by `pnpm db:generate`; `_journal.json` and existing migrations are never edited by hand.
- Boundary: don't touch `server/src/modules/reviews/**`, `db/schema/runs.ts`, `contracts/observability.ts`, `contracts/platform.ts` or `client/src/app/repos/[repoId]/pulls/[number]/**`. Only small additive edits to `vendor/ui/nav.ts`, `messages/en/shell.json`, `app-shell/helpers.ts`, `modules/index.ts`, `db/schema.ts` and `container.ts`.
- Onion (`onion-architecture`): `ci/{domain,generate,ingest,zip,ports,service,ingest-service}.ts` never import `db/`, adapters, a repository, `container`, Fastify or `fs`. `routes.ts` builds services from `app.container` getters typed as ports and imports only `type`s from `../agents|skills|repos|pulls/ports.js`.
- DB tests are `*.it.test.ts`, need Docker, and run with `TESTCONTAINERS_RYUK_DISABLED=true`.
- Client tiers `vendor ← lib ← components ← app`; every string goes in `messages/en/ci.json`.

## Insights applied
- server/INSIGHTS 2026-11-27 (boot reaper flips `running`) → CI agent runs are inserted terminal only.
- server/INSIGHTS 2026-11-28 (drizzle-kit needs a TTY for add+drop) → 0017 only adds columns and indexes.
- server/INSIGHTS 2026-11-27 (prove atomicity with a raising BEFORE trigger) → T8 test for the ci_run + agent_run transaction.
- server/INSIGHTS 2026-11-27 (drizzle wraps errors with SQL params) → `failed[].message` comes from GitHub errors only, never a DB `err.message`.
- server/INSIGHTS 2026-12-01 / 2026-12-03 (params 422, keep `:id`) → route tests assert 422; the param is `:id`.
- server/INSIGHTS 2026-12-03 (fixture vs response schema) → test fixtures use the `CiVerdict` enum values.
- server/INSIGHTS 2026-11-27 (`agentsRepo` returns the snake_case DTO) → the generator reads `system_prompt`, `ci_fail_on`.
- root INSIGHTS 2026-12-03 (a new top-level module needs tooling edits) → Q2 Human action for `agent-runner`.
- root INSIGHTS 2026-12-10 (a 404 test passes when the route is missing) → route tests include a control request.
- client/INSIGHTS 2026-12-10 (`CLIENT_NAMESPACES`) → add `ci`.
- client/INSIGHTS 2026-11-28 (Modal children unpadded; `relativeTime` needs a clamped `now`) → padded body; `useNow` + `clampNow`.
- client/INSIGHTS 2026-11-26 (`meta: { errorToast: false }` for inline errors) → all CI mutations.
- client/INSIGHTS 2021-11-21 / 2026-12-09 (Toggle and Checkbox have no accessible name) → each trigger Toggle sits inside a `<label>`.
- client/INSIGHTS 2026-12-10 (several role=status elements) → tests find status by text.
- agent-runner/INSIGHTS 2026-12-16 (test the bundle; ncc type-checks tests) → T3 runs `pnpm build` and `bundle.test.ts`. Open question 2026-07-08 (post_as wiring) is closed by `DEVDIGEST_POST_AS` in the workflow.

## Skills check
| Skill | Files | Rules that shape the tasks | Exceptions |
|---|---|---|---|
| zod | `vendor/shared/contracts/eval-ci.ts`, `ci/routes.ts` | export schema + `z.infer` type; enums for triggers, post_as, verdict, reasons; `.max()` on files; `safeParse` for artifacts; strict manifest for edits | none |
| onion-architecture | `server/src/modules/ci/**`, `adapters/**`, `platform/{container,config}.ts`, `server/test/ci-*` | inside-out order; ports in `ci/ports.ts` and `adapters.ts`; mocks in `mocks.ts`; layer check | none |
| drizzle-orm-patterns | `db/schema/ci.ts`, `db/schema.ts`, `ci/repository.ts` | `db:generate`; transaction for record; `onConflictDoNothing`/`onConflictDoUpdate` on unique indexes; rows mapped to domain | none |
| postgresql-table-design | `db/schema/ci.ts`, migration 0017 | `bigint` GitHub ids; `text` + CHECK for verdict; FK indexes; `timestamptz` | NOT NULL adds without default on two tables that have never been written (see Risks) |
| fastify-best-practices | `ci/routes.ts`, `modules/index.ts`, `platform/container.ts`, `platform/config.ts` | thin handlers; schema params/body/response; route `bodyLimit`; binary reply via `reply.type` | the zip route has no response schema (binary) |
| typescript-expert | all new `.ts` | discriminated union for `classifyRun`; no `any`; exhaustive switches | none |
| frontend-ui-architecture | `client/src/**` new files | placement as in Decisions; hooks in `lib/hooks/ci.ts` with a key factory; strings in `ci.json`; `@/` imports | none |
| react-best-practices | `.tsx`, `lib/hooks/ci.ts` | wizard state in `useReducer`; no effect-driven fetch; derived values computed | none |
| next-best-practices | `app/ci-runs/page.tsx`, `app/agents/[id]/**` | thin page; `'use client'` on leaves; `useSearchParams` already wrapped | none |
| react-testing-library | `client/src/**/*.test.tsx` (test-writer) | `renderWithProviders`; mock hook modules; `userEvent`; role queries | none |

## PR slicing
One branch, `feat/export-to-ci`, with three sequential slices. Each slice is a reviewable range of commits; the main session commits after the slice's plan-verifier check.
- **S1 Foundations:** T1–T5 (contracts, schema + migration, runner identity, GitHub port, zip codec).
- **S2 Server `modules/ci`:** T6–T11 (generator, ingest verification, repository and wiring, services, routes).
- **S3 Client + e2e:** T12–T17 (data layer, shared cells, CI tab, wizard, CI Runs page and nav, smoke flow).

## Execution mode
- **Single-agent.** For each slice:
  1. test-writer writes the `[TDD]` tests (T5, T6, T7), which must fail first;
  2. `implementer` runs the slice's tasks in order;
  3. `test-writer` writes the remaining tests of the slice;
  4. `architecture-reviewer`;
  5. `plan-verifier` (slice).

  After S3, T18 `plan-verifier` checks the whole spec.
- **Multi-agent** (not recommended). After S1, S2 and the hook and component parts of S3 could run in parallel against S1's contracts. The sync points would be the `vendor/shared` rsync, `container.ts` and `modules/index.ts`.
- **Recommended: single.** The product owner decided it, every slice depends on S1 contracts, and a parallel session already edits the shared files.

## Tasks
- [ ] T1 Shared contracts → AC-76 (+ enables AC-20, 23, 33, 46, 59, 93) → `ci-contracts.test.ts`
- [ ] T2 Schema + migration 0017 → enables AC-46, 55, 88, 92, 95 → `ci-repository.it.test.ts`
- [ ] T3 Runner artifact identity → AC-74, AC-75 → `agent-runner/src/run.test.ts`
- [ ] T4 GitHub port additions + Octokit + mock → enables AC-33, 40–43, 48, 50, 77, 80 → `octokit-ci.test.ts`
- [ ] T5 Zip codec [TDD] → AC-45, AC-80, AC-86 (caps) → `ci-zip.test.ts`
- [ ] T6 Bundle generator [TDD] → AC-23 (order), 51, 53, 54, 55 (slug), 56, 57, 59, 60, 61, 62–73 → `ci-generate.test.ts`
- [ ] T7 Ingest verification [TDD] → AC-79, 81–86, 90, 91 → `ci-ingest.test.ts`
- [ ] T8 Ports, repository, bundle adapter, wiring → AC-46, 55, 56, 88, 92, 95 → `ci-repository.it.test.ts`
- [ ] T9 `CiService` (preview/export/zip/update/overview) → AC-1, 3, 5, 11, 14, 33, 40–43, 46, 48–50, 52, 55, 58 → `ci-service.test.ts`
- [ ] T10 `CiIngestService` (refresh/list) → AC-77, 78, 87–90, 92–95, 97 → `ci-refresh.test.ts`
- [ ] T11 Routes + registration + env docs → all routes, AC-35, 59, 92 → `ci-routes.it.test.ts`
- [ ] T12 Client data layer → enables S3 ACs, AC-104 → `github-urls.test.ts`
- [ ] T13 Shared cells (`ci-verdict`, `github-link`) → AC-97 (verdict), AC-104 → `GithubLink.test.tsx`
- [ ] T14 CI tab → AC-1–AC-16 → `CiTab.test.tsx`
- [ ] T15 Export wizard → AC-17–AC-39, AC-44, 45, 47 → `ExportWizard.test.tsx` + one test per step
- [ ] T16 CI Runs page + nav → AC-96–AC-104 → `CiRunsView.test.tsx`
- [ ] T17 e2e smoke flow → AC-96, AC-101 → `16-ci-runs.flow.json`
- [ ] T18 Verify (plan-verifier, read-only) → all ACs → traceability matrix

### T1. Shared contracts (module: shared) → AC-76
- Files: modify `server/src/vendor/shared/contracts/eval-ci.ts`; rsync to `client/src/vendor/shared/`.
- Change: additive except where the spec tightens.
  - `CiTrigger` enum `opened|synchronize|reopened`; `CiPostAs`; `CiVerdict` `passed|changes_requested|failed`; `CiSecretStatus` `set|not_set|unknown|auto`; `CiRejectReason` (6 reasons).
  - `CiExportInput`:
    - `repo` regex `^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$`;
    - `triggers: z.array(CiTrigger).min(1)`, keeping its default;
    - `files?: z.array({ path: z.string().max(300), contents: z.string().max(100_000) }).max(64)`;
    - `base` is kept and unused.
  - `CiFile` gains `bundled?` and `size_bytes?`.
  - New `CiPreview`, `AgentCiOverview`, `CiRefreshInput { agent_id?: uuid }`, `CiRefreshResult`, `CiUpdateItem { repo, pr_url: string|null, error: string|null }` and `CiUpdateResult = z.array(CiUpdateItem)`.
  - `CiInstallation` and `CiRun` gain the spec's optional/nullable fields.
  - `CiResultArtifact` gains optional `repository` (string min 1), `repository_id` and `run_id` (int positive), and `head_sha` (`/^[0-9a-f]{40}$/`).
- Skills: zod.
- Tests (test-writer): `server/test/ci-contracts.test.ts`:
  - an artifact without identity parses (AC-76) and one with identity keeps it;
  - `CiExportInput` rejects `pull_request_target`-like triggers, an empty trigger list and `a/b/c`;
  - oversized file contents are rejected.
- Done when:
  - `diff -r server/src/vendor/shared client/src/vendor/shared` is empty
  - `pnpm typecheck` (cwd server) and `pnpm typecheck` (cwd client) pass
  - `pnpm typecheck` (cwd agent-runner) passes
  - `pnpm exec vitest run ci-contracts` (cwd server) passes

### T2. Schema + migration (module: server) → enables AC-46, 55, 88, 92, 95
- Files: modify `server/src/db/schema/ci.ts`; check `server/src/db/schema.ts` (the barrel already exports `ci`, `:24,80-81`; edit only if needed); create `server/src/db/migrations/0017_*.sql` + meta via `pnpm db:generate`.
- Change:
  - `ci_installations` gains:
    - `repo_github_id bigint NOT NULL` and `agent_slug text NOT NULL`;
    - `post_as text NOT NULL DEFAULT 'github_review'`, `triggers text[] NOT NULL DEFAULT '{opened,synchronize}'`, `workflow_version integer NOT NULL DEFAULT 1`;
    - `pr_url text`, `last_ingested_at timestamptz`;
    - unique index `(agent_id, repo_github_id)` and index `(repo_github_id)`.
  - `ci_runs` gains:
    - `workspace_id uuid NOT NULL → workspaces ON DELETE CASCADE`;
    - `agent_id → agents SET NULL` and `agent_run_id → agent_runs SET NULL` (import from `runs.ts`, read-only);
    - `repo text NOT NULL`, `head_sha text`, `github_run_id bigint NOT NULL UNIQUE`;
    - `verdict text NOT NULL CHECK (verdict IN ('passed','changes_requested','failed'))`;
    - `critical`, `warning`, `suggestion`, `duration_ms` integers, and `pr_url text`;
    - indexes `(workspace_id, ran_at)`, `(agent_id, ran_at)`, `(ci_installation_id)`, `(agent_run_id)`.
- Skills: drizzle-orm-patterns, postgresql-table-design.
- Tests: covered by T8's `ci-repository.it.test.ts`, since `startPg` runs migrations.
- Done when:
  - exactly one new migration file; `_journal.json` changed only by drizzle-kit; no existing migration changed
  - the migration SQL contains only `ADD COLUMN`, `CREATE INDEX` and constraints (no DROP/RENAME)
  - `pnpm typecheck` (cwd server) passes
- Human action: `pnpm db:migrate` on dev databases after pulling.

### T3. Runner artifact identity (module: agent-runner) → AC-74, AC-75
- Files: modify `agent-runner/src/context.ts`, `src/artifact.ts`, `src/run.ts` and `README.md` (env table :102-119).
- Change:
  - `EventPayload.pull_request.head?: { sha }` and `PrContext.headSha?`;
  - `BuildResultArtifactInput` gains optional `repository`, `repositoryId`, `runId`, `headSha`, and the builder includes only the defined ones;
  - `run.ts:155` passes `deps.env.GITHUB_REPOSITORY`, `GITHUB_REPOSITORY_ID` and `GITHUB_RUN_ID`, each parsed to a positive int or omitted;
  - the new vars are not added to the `config.ts` required check.
- Skills: none in the table (agent-runner is outside skill-map); follow `agent-runner/AGENTS.md`.
- Tests (test-writer, after the Q2 Human action): `agent-runner/src/run.test.ts`:
  - with the env and event set, the artifact has all four fields (AC-74);
  - with them unset or non-numeric, the fields are absent and the review completes with exit code unchanged (AC-75).
- Done when:
  - `pnpm typecheck` · `pnpm test` · `pnpm build` (cwd agent-runner) pass, `bundle.test.ts` included
- Human action: Q2. Add `agent-runner` to `guard.mjs` `MODULES` and `test-paths` before test-writer runs.

### T4. GitHub port additions (module: server) → enables AC-33, 40–43, 48, 50, 77, 80
- Files: modify `server/src/vendor/shared/adapters.ts` (+ rsync), `server/src/adapters/github/octokit.ts`, `server/src/adapters/mocks.ts`.
- Change:
  - Add the five port methods (Decisions).
  - Octokit side:
    - `repos.get`;
    - `request('GET /repos/{owner}/{repo}/actions/secrets/{name}')`;
    - `actions.listWorkflowRuns({ workflow_id: 'devdigest-review.yml', event, status, per_page })`;
    - `actions.listWorkflowRunArtifacts`;
    - `actions.downloadArtifact({ archive_format: 'zip' })` read as `ArrayBuffer`, rejected over `maxBytes`.
  - All new calls use `call(withTimeout(…, TIMEOUT))`.
  - `commitFiles`: a `getRef(branch)` error other than 404 is rethrown.
  - `MockGitHubOptions` gains `repository`, `secretStatus`, `workflowRuns`, `artifacts` and `artifactZips`, plus recorders.
- Skills: onion-architecture, typescript-expert, zod (`adapters.ts` is under `vendor/shared`).
- Tests (test-writer): `server/test/octokit-ci.test.ts`, stubbing `fetch` like `test/octokit-adapter.test.ts:18-35`:
  - each new method maps its response; secret 200/404/403 → set/not_set/unknown;
  - download over the cap rejects;
  - `commitFiles` with `getRef` 403 does not create a ref from base.
- Done when:
  - `pnpm typecheck` · `pnpm exec tsc --noEmit -p tsconfig.test.json` · `pnpm exec vitest run --exclude '**/*.it.test.ts'` · layer check (cwd server) pass
  - `diff -r` of the shared copies is empty

### T5. Zip codec [TDD] (module: server) → AC-45, AC-80, AC-86
- Files: create `server/src/modules/ci/zip.ts`.
- Change: `writeZip(files: {path, contents}[]) → Uint8Array` and `readSingleEntry(bytes, caps) → { ok: true, text } | { ok: false }` (Decisions).
- Skills: onion-architecture, typescript-expert.
- Tests (test-writer, first): `server/test/ci-zip.test.ts`:
  - a round trip keeps paths and contents;
  - rejected: archive > 1 MiB, 2 entries, wrong entry name, declared size > 256 KiB, a deflate bomb that inflates past 256 KiB (rejected without a full inflate), truncated bytes.
- Done when:
  - the tests fail before `zip.ts` exists and pass after
  - layer check (cwd server) passes; `zip.ts` imports only `node:zlib`

### T6. Bundle generator [TDD] (module: server) → AC-23, 51, 53–57, 59–73
- Files: create `server/src/modules/ci/domain.ts` (paths, `WORKFLOW_VERSION = 1`, the pinned SHAs with version comments, `CI_BRANCH = 'devdigest/ci'`, PR title) and `server/src/modules/ci/generate.ts`.
- Change: `slugify`, `skillFiles` (throws `ValidationError` naming both skills on a slug collision), `buildManifest`, `buildWorkflow`, `buildMemoryFile`, `buildBundle`, `editablePaths`, `applyEdits` (Decisions).
- Skills: onion-architecture, typescript-expert, zod.
- Tests (test-writer, first): `server/test/ci-generate.test.ts`:
  - file order is exact (AC-23);
  - the manifest passes `AgentManifest.strict()` and keeps skill order and `ci_fail_on` (AC-51);
  - slug rules and collision (AC-53, AC-54);
  - memory lines (AC-56); runner files (AC-57);
  - edits to an unknown path or a bad or non-openrouter manifest are rejected (AC-59, AC-60);
  - a secret-scan regex finds nothing beyond the two `secrets.*` references (AC-61);
  - workflow assertions for AC-62–AC-72: no `pull_request_target`, exact types, permissions block, `@[0-9a-f]{40} # v`, job id/name, fork guard, base-sha checkout without credentials and no head ref, env block, no `${{` inside `run:`, upload step, first line;
  - the same input gives a byte-identical workflow (AC-73).
- Done when: the tests fail before and pass after; `pnpm exec vitest run ci-generate` (cwd server) passes.

### T7. Ingest verification [TDD] (module: server) → AC-79, 81–86, 90, 91
- Files: create `server/src/modules/ci/ingest.ts`.
- Change: `classifyRun` as in Decisions. Artifact bytes are given as `readSingleEntry` output + `CiResultArtifact.safeParse`.
- Skills: onion-architecture, typescript-expert, zod.
- Tests (test-writer, first): `server/test/ci-ingest.test.ts`:
  - one case per reason, in the spec's order;
  - ignored conclusions (Q4);
  - `failed` without an artifact takes repo and PR from the run;
  - `success` without an artifact → `invalid_artifact`; an expired artifact → `invalid_artifact`;
  - verdict table (AC-91).
- Done when: the tests fail before and pass after; layer check passes.

### T8. Ports, repository, bundle adapter, wiring (module: server) → AC-46, 55, 56, 88, 92, 95
- Files: create `server/src/modules/ci/ports.ts`, `server/src/modules/ci/repository.ts` and `server/src/adapters/runner-bundle/fs-runner-bundle.ts`. Modify `server/src/platform/config.ts` (`AGENT_RUNNER_BUNDLE` → `agentRunnerBundlePath`) and `server/src/platform/container.ts` (`get ciRepo(): CiStore`, `runnerBundle(): RunnerBundleSource`, override slots `ciRepo?` and `runnerBundle?`); add `MockRunnerBundleSource` to `mocks.ts`.
- Change: `CiStore` methods:
  - `findInstallation(agentId, repoGithubId)` and `installationOfOtherAgent(ws, repoGithubId, agentId)` → `{ agentName }`;
  - `upsertInstallation`, which never overwrites `agent_slug`;
  - `listInstallations(ws, agentId?)` and `overview(ws, agentId)` with `last_run`, the 10 latest runs and `active_repos`;
  - `listRuns(ws, limit 100)` with the agent name; `knownRunIds(ids)`;
  - `recordRun(draft, agentRunDraft)` → `'inserted' | 'known'` (transaction, Decisions);
  - `setLastIngested(id, at)`; `repoLearnings(ws, repoId)`.
- Skills: drizzle-orm-patterns, onion-architecture, fastify-best-practices (`platform/**`), typescript-expert.
- Tests (test-writer): `server/test/ci-repository.it.test.ts`:
  - the upsert keeps the first slug (AC-55) and sets `pr_url` null for zip (AC-46);
  - `recordRun` twice, and two concurrent calls, give one row (AC-92);
  - a raising BEFORE trigger on `agent_runs` leaves no `ci_runs` row;
  - agent runs are written with `source='ci'` and a terminal status;
  - learnings are filtered by kind, scope and repo (AC-56);
  - `setLastIngested` (AC-95).
- Done when:
  - `pnpm exec vitest run .it.test` (cwd server, Docker) passes, or is reported `skipped (no Docker)`
  - typecheck, test typecheck and layer check pass

### T9. CiService (module: server) → AC-1, 3, 5, 11, 14, 33, 40–43, 46, 48–50, 52, 55, 58
- Files: create `server/src/modules/ci/service.ts`.
- Constructor ports: `CiStore`, `RunnerBundleSource`, lazy `() => Promise<GitHubClient>`, `Pick<AgentsPort,'getById'>`, `Pick<SkillsPort,'effectiveForAgent'>`, `Pick<ReposPort,'findByFullName'>`.
- `preview`:
  1. agent (404) and provider check (AC-52);
  2. `getRepository` (AC-50);
  3. other-agent check (`ConflictError` naming the agent, AC-49);
  4. bundle present (`ConfigError` with the `pnpm build` hint, AC-58);
  5. slug, stored or new (AC-55); learnings when the repo is imported;
  6. `actionsSecretStatus`, with errors → `unknown`;
  7. returns `CiPreview` with `GITHUB_TOKEN: auto`.
- `export(open_pr | files)`: the same checks, then `applyEdits`, `commitFiles` on `CI_BRANCH` from `defaultBranch`, `findOpenPr` or else `openPullRequest`, then upsert (AC-40–43, 46, 48).
- `zip`: the same checks → `writeZip` + upsert.
- `update`: per installation, regenerate with stored post_as, triggers and slug; errors go per item (AC-11, AC-12).
- `overview`.
- Skills: onion-architecture, typescript-expert.
- Tests (test-writer): `server/test/ci-service.test.ts` with in-memory fakes and `MockGitHubClient`:
  - each refusal (AC-49, 50, 52, 58);
  - AC-48 mapping for 403, 404 and 422 "workflow";
  - commit goes only to `devdigest/ci` on the default branch (AC-40, 43);
  - an open PR is reused vs a new PR is opened (AC-41, 42);
  - the update loop goes on after one failure (AC-11, 12).
- Done when: unit, typecheck and layer-check commands pass.

### T10. CiIngestService (module: server) → AC-77, 78, 87–90, 92–95, 97
- Files: create `server/src/modules/ci/ingest-service.ts`.
- `refresh(ws, agentId?)`, per installation:
  1. `listWorkflowRuns(…, perPage 50)`; a 404 → none;
  2. drop known ids before any artifact call (AC-78);
  3. for each run: list artifacts → download only when it is the matching, unexpired artifact of ≤ 1 MiB → `readSingleEntry` → `classifyRun`;
  4. `record` → `recordRun` with the PR link via `findByFullName` + `PullsPort.findByNumber` (AC-89); `reject` → `rejected[]`.

  A GitHub error goes to `failed[]` and the loop continues (AC-94); `setLastIngested` runs on success. Returns `CiRefreshResult`.
- `listRuns(ws)`: 100 newest.
- Skills: onion-architecture, typescript-expert.
- Tests (test-writer): `server/test/ci-refresh.test.ts`:
  - known runs never download (AC-78);
  - rejected runs are not written (AC-87);
  - result counts (AC-93); one installation throws and others still run (AC-94);
  - linked vs unlinked PR (AC-89); a `failure` without an artifact is recorded as failed (AC-90).
- Done when: unit, typecheck and layer-check commands pass.

### T11. Routes + registration (module: server) → all routes, AC-35, 59, 92
- Files: create `server/src/modules/ci/routes.ts` and `index.ts`; add one import and one entry to `server/src/modules/index.ts:1-16,31-47`; add an `AGENT_RUNNER_BUNDLE` row to `server/README.md:96-107`.
- Change: the 7 spec routes plus the existing `PUT /agents/:id`, unchanged.
  - `IdParams` (`_shared/schemas.ts:11`); body and response schemas from T1;
  - zip via `reply.type('application/zip').header('content-disposition', …)`; `bodyLimit` on the file routes.
- Skills: fastify-best-practices, zod, onion-architecture.
- Tests (test-writer): `server/test/ci-routes.it.test.ts` (`startPg` + `seed` + `buildTestApp({ overrides: { github: MockGitHubClient, runnerBundle } })`):
  - preview → export → `GET /agents/:id/ci` lists the installation (AC-1, 44);
  - the zip has `content-type` and every path (AC-45);
  - unknown edited path → 422 naming it (AC-59);
  - unknown keys such as `openrouter_api_key` are stripped and never stored (AC-35, NFR);
  - two parallel refreshes give one `ci_runs` row (AC-92); `GET /ci/runs` shape;
  - a malformed id → 422, plus a control request;
  - `GET /pulls/:id/runs` still returns 200 with a linked CI run (Q5).
- Done when:
  - all server commands, including `.it.test` (Docker), pass
  - `ci` is registered in `modules/index.ts` by an additive diff only

### T12. Client data layer (module: client) → enables S3; AC-104
- Files:
  - create `client/src/lib/hooks/ci.ts`:
    - `ciKeys { all, agent(id), runs() }`;
    - `useAgentCi`, `useCiRuns`;
    - mutations `useCiPreview`, `useExportCi`, `useCiZip`, `useUpdateCi`, `useRefreshCiRuns`, all with `meta: { errorToast: false }`, invalidating through `ciKeys`;
  - modify `client/src/lib/api.ts` (add `apiFetchBlob`), `client/src/lib/github-urls.ts` (add `safeGithubUrl(url): string | null`: https and host `github.com` only) and `client/src/i18n/client-messages.ts:10` (add `"ci"`);
  - create `client/src/lib/download.ts` (`downloadBlob(blob, filename)`);
  - extend `client/messages/en/ci.json` with keys for CI tab states, wizard steps, secrets, update results, reject reasons, "deleted agent", "bundled, {kb} KB", the memory note and errors.
- Skills: frontend-ui-architecture, react-best-practices, typescript-expert.
- Tests (test-writer): `client/src/lib/github-urls.test.ts` (`safeGithubUrl` accepts and rejects); `client-messages.test.ts` stays green.
- Done when: `pnpm typecheck` · `pnpm lint` · `pnpm test` (cwd client) pass.

### T13. Shared CI cells (module: client) → AC-97 (verdict), AC-104
- Files: create `client/src/components/ci-verdict/{CiVerdict.tsx,index.ts}` (badge for the 3 verdicts) and `client/src/components/github-link/{GithubLink.tsx,index.ts}`, which renders `<a target="_blank" rel="noopener noreferrer">` only for `safeGithubUrl`, else plain text.
- Skills: frontend-ui-architecture, react-best-practices.
- Tests (test-writer): `GithubLink.test.tsx`: a github URL renders a link with the rel attribute; `javascript:` and `http://evil` render no link.
- Done when: client commands pass.

### T14. CI tab (module: client) → AC-1–AC-16
- Files:
  - modify `[id]/_components/AgentDetailView/helpers.ts:2` (+ `"ci"`), `AgentEditor/constants.ts` (+ tab entry with an existing `IconName`; receives `CI_FAIL_ON_VALUES` from `ConfigTab/constants.ts:10`), `AgentEditor/AgentEditor.tsx:22-33` (+ `ci` branch) and `ConfigTab.tsx` (import path);
  - create `AgentEditor/_components/CiTab/{CiTab.tsx,InstallationRow.tsx,RecentRuns.tsx,UpdateResults.tsx,helpers.ts,index.ts}`.
- Change:
  - `useAgentCi(agent.id)`;
  - loading shows skeleton rows (AC-15); an error shows `ErrorState` with retry (AC-16); no installations show the empty state with "Add to CI" (AC-7);
  - rows show repo, "GitHub Actions", version, last-run status or "No runs yet", and relative time via `useNow`/`clampNow` (AC-3); a `GithubLink` to the PR (AC-4);
  - "Active in N repos" badge (AC-5);
  - "Add to CI" and a dashed row open the wizard (AC-6);
  - the fail-on `SelectInput` saves through `useUpdateAgent` (AC-8, 9) and shows a hint (AC-10);
  - "Update CI config" (AC-11–13);
  - 10 recent runs (AC-14).
- Skills: frontend-ui-architecture, react-best-practices, next-best-practices, typescript-expert.
- Tests (test-writer): `CiTab.test.tsx` (mock `@/lib/hooks/ci` and `@/lib/hooks/agents`):
  - list, badge and link; empty state; skeleton; error + retry;
  - fail-on save; update results per repo; update button disabled states.
  - Update the `AgentEditor.test.tsx` and `AgentDetailView.test.tsx` mocks for `?tab=ci` (AC-2).
- Done when: client commands pass.

### T15. Export wizard (module: client) → AC-17–AC-39, AC-44, 45, 47
- Files: create `client/src/app/agents/[id]/_components/ExportWizard/{ExportWizard.tsx,useExportWizard.ts,helpers.ts,constants.ts,index.ts}` and `_components/{TargetStep,PreviewStep,ConfigureStep,InstallStep}/`; CiTab mounts it.
- Change:
  - **Modal** with title and subtitle, padded body, `ExportWizardSteps` (AC-17).
  - **Reducer:** step, repo, triggers, postAs, edits by path, preview, result. Back keeps state (AC-21); close unmounts (AC-22).
  - **Target:** GHA card selected and "recommended"; three disabled non-focusable cards marked "coming soon" (AC-18); `TextInput` + `<datalist>` of `useRepos()` full names (AC-19); `isValidRepo` gates Continue (AC-20).
  - **Preview:**
    - mutation on entry (AC-23); the workflow is selected first (AC-24);
    - `Textarea mono` for editable files with an "editable" mark (AC-25);
    - read-only memory and package files, and the runner shown as "bundled, N KB" (AC-26), with the memory note (AC-27);
    - Reset (AC-28); Continue disabled while pending or on error (AC-29); error + retry (AC-30).
  - **Configure:**
    - trigger toggles inside labels with defaults opened and synchronize (AC-31); Continue needs at least one trigger (AC-32);
    - secrets block with status and the `gh secret set` hint (AC-33, 34); no secret input (AC-35);
    - post-as radios (AC-36); fail-on info (AC-37);
    - controls disabled with a note once the workflow was edited (AC-38).
  - **Install:**
    - two options with the count text (AC-39);
    - Open PR sends `files` = edited editable files → success link and invalidates `ciKeys.agent` (AC-44);
    - zip → `downloadBlob(…, "devdigest-ci-<name>.zip")` (AC-45);
    - button disabled while pending (AC-47); server error message shown (AC-48–50).
- Skills: frontend-ui-architecture, react-best-practices, next-best-practices, typescript-expert.
- Tests (test-writer):
  - `ExportWizard.test.tsx`: full flow Target → Install with an edit kept across Back (AC-21); close discards with no call (AC-22);
  - `TargetStep.test.tsx` (AC-18–20), `PreviewStep.test.tsx` (AC-23–30), `ConfigureStep.test.tsx` (AC-31–38, no password or secret input), `InstallStep.test.tsx` (AC-39, 44, 45, 47, error text);
  - `helpers.test.ts` for `isValidRepo` and the edited-files diff.
- Done when: client commands pass.

### T16. CI Runs page + nav (module: client) → AC-96–AC-104
- Files: create `client/src/app/ci-runs/page.tsx` and `client/src/app/ci-runs/_components/CiRunsView/{CiRunsView.tsx,RefreshSummary.tsx,constants.ts,styles.ts,index.ts}`; additive edit to `client/src/vendor/ui/nav.ts:21-35` (new group `{ section: "GLOBAL", items: [{ key: "ci-runs", label: "CI Runs", icon, href: "/ci-runs" }] }`). `shell.json` and `app-shell/helpers.ts` already cover it.
- Change:
  - `AppShell` crumb; table modelled on `PullsListView.tsx:62-117` with the AC-97 columns;
  - "—" for an unknown cost or duration (`useFormat`) (AC-103);
  - Refresh button shows "Refreshing…" while disabled (AC-100), then reloads (AC-98);
  - summary and rejected list in `aria-live="polite"` (AC-99); empty state (AC-101); error + retry (AC-102); `GithubLink` (AC-104).
- Skills: frontend-ui-architecture, react-best-practices, next-best-practices.
- Tests (test-writer): `CiRunsView.test.tsx`: rows and links; refresh pending, then summary with readable reasons; empty; list error and refresh error with retry. A `nav` test checks the GLOBAL item (AC-96).
- Done when: client commands pass; the `nav.ts` diff is additive only.

### T17. e2e smoke flow (module: e2e) → AC-96, AC-101
- Files: create `e2e/specs/16-ci-runs.flow.json`: open `{BASE}/ci-runs` → wait for "CI Runs" → wait for "No CI runs yet".
- Why only this: the hermetic stack (`scripts/e2e.sh:125-134`) runs the real server with no GitHub mock or env switch, so preview, export and refresh would call real GitHub. A deeper flow is expensive and is skipped.
- Done when: `npm run typecheck` (cwd e2e) passes; `npm run e2e:hermetic` is run by the main session if agent-browser is available.

### T18. Verify → all ACs
- Agent: `plan-verifier` (read-only), after implementer, test-writer and architecture-reviewer for S3.
- Input: this plan, the spec, branch `feat/export-to-ci`.
- Done when:
  - every task's *Done when* and every P1/P2 AC is **Met** with evidence;
  - the matrix below has a task and a test for each P1/P2 AC, and a commit or `uncommitted`.

## Traceability matrix          (commit column: sha, or `uncommitted` until the main session commits)
| AC | Priority | Tasks | Tests | Commit |
|---|---|---|---|---|
| AC-1, 3, 7, 8, 9, 11, 12, 16 | P1 | T9, T14 | ci-service.test.ts, CiTab.test.tsx | — |
| AC-2 | P1 | T14 | AgentDetailView.test.tsx | — |
| AC-4, 5, 10, 13, 14, 15 | P2 | T9, T14 | CiTab.test.tsx | — |
| AC-6 | P1 | T14, T15 | CiTab.test.tsx | — |
| AC-17–20 | P1 | T15 | ExportWizard.test.tsx, TargetStep.test.tsx, helpers.test.ts | — |
| AC-21, 22 | P2 | T15 | ExportWizard.test.tsx | — |
| AC-23–26, 29, 30 | P1 | T6, T9, T15 | ci-generate.test.ts, PreviewStep.test.tsx | — |
| AC-27, 28 | P2 | T15 | PreviewStep.test.tsx | — |
| AC-31–37 | P1 | T9, T15 | ConfigureStep.test.tsx, ci-service.test.ts | — |
| AC-38 | P2 | T15 | ConfigureStep.test.tsx | — |
| AC-39–43, 46–50 | P1 | T4, T8, T9, T11, T15 | ci-service.test.ts, octokit-ci.test.ts, ci-routes.it.test.ts, InstallStep.test.tsx | — |
| AC-44, 45 | P1 | T5, T11, T15 | ci-zip.test.ts, ci-routes.it.test.ts, InstallStep.test.tsx | — |
| AC-51–55, 57–61 | P1 | T6, T9, T11 | ci-generate.test.ts, ci-service.test.ts, ci-routes.it.test.ts | — |
| AC-56 | P2 | T6, T8 | ci-generate.test.ts, ci-repository.it.test.ts | — |
| AC-62–72 | P1 | T6 | ci-generate.test.ts | — |
| AC-73 | P2 | T6 | ci-generate.test.ts | — |
| AC-74, 75 | P1 | T3 | agent-runner/src/run.test.ts | — |
| AC-76 | P1 | T1 | ci-contracts.test.ts | — |
| AC-77, 78, 87–89, 93, 94 | P1 | T10 | ci-refresh.test.ts | — |
| AC-79 | P2 | T7 | ci-ingest.test.ts | — |
| AC-80–86, 90, 91 | P1 | T5, T7, T10 | ci-zip.test.ts, ci-ingest.test.ts, ci-refresh.test.ts | — |
| AC-92 | P1 | T8, T11 | ci-repository.it.test.ts, ci-routes.it.test.ts | — |
| AC-95 | P2 | T8, T10 | ci-repository.it.test.ts, ci-refresh.test.ts | — |
| AC-96–102, 104 | P1 | T13, T16, T17 | CiRunsView.test.tsx, GithubLink.test.tsx, 16-ci-runs.flow.json | — |
| AC-103 | P2 | T16 | CiRunsView.test.tsx | — |

## Verification
1. **shared:** `diff -r server/src/vendor/shared client/src/vendor/shared` (empty).
2. **server:** `pnpm typecheck` · `pnpm exec tsc --noEmit -p tsconfig.test.json` · `pnpm exec vitest run --exclude '**/*.it.test.ts'` · `pnpm exec depcruise src ../reviewer-core/src --config ../.claude/skills/onion-architecture/assets/depcruise.cjs --ignore-known ../.claude/skills/onion-architecture/assets/known-violations.json` · `TESTCONTAINERS_RYUK_DISABLED=true pnpm exec vitest run .it.test` (Docker).
3. **agent-runner:** `pnpm typecheck` · `pnpm test` · `pnpm build`.
4. **client:** `pnpm typecheck` · `pnpm lint` · `pnpm test`.
5. **e2e:** `npm run typecheck`; optionally `npm run e2e:hermetic`.
6. **Manual (Human):**
   - `pnpm build` in agent-runner; `pnpm db:migrate`;
   - use a token with Contents + Workflows write, Actions read and Secrets metadata;
   - export to a test repo, then merge;
   - open a PR, refresh CI Runs.

## Out of scope / for reviewers
- **Out of scope:** CircleCI, Jenkins and CLI generators; webhooks; uninstall; CI Runs filters and pagination; UX proposals P1–P3; filtering CI runs out of `reviews/**` queries (R1); an agent-runner CI workflow (R2).
- **Architecture review hotspots:**
  - new GitHub port methods and the `commitFiles` behaviour change;
  - the `RunnerBundleSource` port and fs adapter;
  - the `ciRepo` and `runnerBundle` container getters;
  - `ci/repository.ts` writing `agent_runs` (another module's table, outside `reviews/`);
  - `ci/routes.ts` importing types from four modules' `ports.ts`;
  - `zip.ts` using `node:zlib` in the Application ring;
  - client: the route-level `ExportWizard` used by `CiTab`; the new `components/` folders; the `nav.ts` GLOBAL group.
- **Security review hotspots:**
  - the generated workflow (AC-62–72) and the pinned SHAs;
  - the edited-file allowlist and the 100 KB caps; the manifest `JSON.parse`;
  - the repo regex before any GitHub call;
  - zip-bomb caps and single entry; trust only GitHub's run record;
  - no secret in routes, logs, files or DB;
  - `safeGithubUrl` for every external link;
  - the `content-disposition` filename built from a validated repo name;
  - the `bodyLimit` raise;
  - `commitFiles` `force: true` on `devdigest/ci`.

## Risks & open questions
- **CI agent runs in PR views (Q5).** Linked CI runs show in `GET /pulls/:id/runs` and the PR list cost. `RunSummary` has no `source` field. After Multi-Agent Review merges, `agent_runs.multi_agent_run_id` will be null for CI rows. Mitigation: the T11 test proves the PR runs route still returns 200 with a CI row; R1 follows up. Inside B's files, only `/ci/*` and `/agents/:id/ci` list CI runs, and they read `ci_runs`, so nothing to filter there.
- **NOT NULL adds in 0017.** They fail if a dev DB holds hand-made `ci_installations` or `ci_runs` rows. Nothing has ever written them (grep: no code, seed or test). Human: delete such rows before `db:migrate`.
- **Bundle size.** The runner bundle (several MB of JS) goes inline through `createTree` content. If GitHub rejects the size, switch `commitFiles` to `createBlob` per file. That is a port-internal change; the main session decides.
- **Secret status.** It depends on the token. 403 and other errors → `unknown` (AC-33). Classic tokens without admin may get 404 → `not_set`, a false "not set", which is shown only as a hint.
- **`openPullRequest` returns no number.** Not needed; the PR URL is stored.
- **The workflow's first run fails** on the install PR (R3).
- **Tooling for agent-runner (Q2).** Not in `guard.mjs` or `skill-map.json`, so pr-self-review skips agent-runner.
- **A parallel session edits the shared files.** Keep the edits to `modules/index.ts`, `db/schema.ts`, `container.ts` and `nav.ts` to one hunk each. Rebase-conflict risk sits on migration numbering: regenerate 0017 if the other session lands one first. Never renumber by hand.

## Wrap-up
- Docs (doc-writer):
  - `server/docs/` page "Export to CI and authenticated ingest" (flow diagrams, verification order, limits);
  - ADR "CI results are pulled and verified against GitHub's run record, not pushed";
  - ADR "Agent manifest is written as JSON-in-YAML (no server YAML dependency)";
  - client doc for the CI tab and wizard.
- `/engineering-insights wrap-up` (main session) · spec Status → implemented (set by the user).

---
Relevant paths:
- /Users/andriimyronov/dev-digest/.claude/worktrees/export-to-ci/specs/export-to-ci.md
- /Users/andriimyronov/dev-digest/.claude/worktrees/export-to-ci/server/src/vendor/shared/contracts/eval-ci.ts
- /Users/andriimyronov/dev-digest/.claude/worktrees/export-to-ci/server/src/db/schema/ci.ts
- /Users/andriimyronov/dev-digest/.claude/worktrees/export-to-ci/server/src/adapters/github/octokit.ts
- /Users/andriimyronov/dev-digest/.claude/worktrees/export-to-ci/agent-runner/src/artifact.ts
- /Users/andriimyronov/dev-digest/.claude/worktrees/export-to-ci/.claude/agents/hooks/guard.mjs
## G3 decisions (main session, autonomous run, 2026-12-18)
Plan approved: it stays inside session B's file ownership and adds no server/client dependencies.
- Q1 → a (single-agent, sequential slices).
- Q2 → b. `.claude/agents/hooks/guard.mjs` is agent tooling, outside this feature: it stays unchanged.
  The main session writes T3's agent-runner tests itself; reviewers read agent-runner files with Read/Grep.
- Q3 → a (manifest as pretty-printed JSON in `.devdigest/agents/<slug>.yaml`; JSON is valid YAML 1.2).
- Q4 → a (other conclusions ignored like `skipped`).
- Q5 → a (accepted for now; R1 becomes a follow-up for the user).
- R1 → not accepted here (outside B's boundary); listed as a follow-up in the PR.
- R2 → not accepted here (`.github/` CI and `.claude/` skill-map are outside the feature); listed as a follow-up.
- R3 → accepted, workflow only (T6): the generated workflow's run step first checks that
  `.devdigest-base/.devdigest/runner/index.js` exists; if not, it prints
  `::notice::DevDigest is not installed on the base branch yet — skipping review` and exits 0
  (no artifact). This makes the install PR's own run pass. Add one generator test asserting it.
