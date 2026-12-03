# M3 — Smart Diff: implementation plan
Spec: [M3-smart-diff.md](M3-smart-diff.md) · Spec status: ready · Affected modules: server, client, e2e (docs via doc-writer)

## Context
On the PR page's **Files changed** tab, files are grouped by role (core → tests → wiring → docs → boilerplate). Each group header shows how many of its files have findings, each such file card gets a dot, and the latest findings (one review per agent) appear inline under the line they refer to. No LLM call and no GitHub call.

What already exists (all checked):
- **Contracts.** `SmartDiffRole` = `['core','wiring','boilerplate']` at `server/src/vendor/shared/contracts/brief.ts:81`. `SmartDiffFile`/`SmartDiffGroup`/`SmartDiff` are at `:84-113`, and `SmartDiffResponse = SmartDiff` at `contracts/review-api.ts:59-61`. The client copy is identical (`client/src/vendor/shared/contracts/brief.ts:81`). `SmartDiff.parse` is tested at `server/test/contracts.test.ts:116-127`.
- **Module registry.** `server/src/modules/index.ts:27-39`; the comment at `:24` reserves "intent/smart-diff".
- **PR files.**
  - `PullsPort.findPull(workspaceId, prId)` (`pulls/ports.ts:58-61`) is workspace-scoped (`pulls/repository.ts:54-68`).
  - `storedDetail(prId)` (`pulls/ports.ts:68`) returns `PrFile[]` with additions and deletions, but has **no ORDER BY** (`pulls/repository.ts:166-183`).
  - `PrFilePatch` in reviews has no additions or deletions (`reviews/domain.ts:32-35`), so we use the pulls port.
- **Reviews.** `ReviewsPort.reviewsForPull(prId)` (`reviews/ports.ts:93`) returns `ReviewRecord[]` (with `agent_id`, `kind`, `created_at`, `findings`), newest first (`reviews/repository.ts:83-86` → `review.repo.ts:50-66`). `latestReviews` (`review.repo.ts:142-166`) keeps one review per PR, so it is **not** used (confirmed decision).
- **Precedents.**
  - A service is built inside `routes.ts` from container getters: `pulls/routes.ts:20-26`, `reviews/routes.ts:26-47`.
  - Thin GET route: `intent/routes.ts:21-28`. `IdParams` (uuid) is at `_shared/schemas.ts:11`.
  - The workspace 404 pattern is `reviews/service.ts:161-163`.
  - Getters `container.pullsRepo` / `container.reviewRepo` are at `platform/container.ts:171-177`.
- **Tests.**
  - Hermetic app: `buildTestApp` + `forbiddenLlm` proxy (`server/test/helpers/app.ts:18-44`).
  - Fresh repo/PR fixture: `setupRepoAndPr` (`server/test/reviews.it.test.ts:65-98`).
  - `MockLLMProvider.calls` (`src/adapters/mocks.ts:67-69`).
  - `MockGitHubClient` does not record reads (`mocks.ts:145-149`), so "no GitHub call" uses a throwing proxy.
- **Seed.**
  - #482 at `server/src/db/seed.ts:109-191` has no patches.
  - `seedIntentDemo` is called at `seed.ts:193-194`.
  - The #483 pattern is `seed-intent.ts:53-130`: transaction + `!existing` guard at `:62-67`. `intentModel()` at `:47-51` is private.
- **Client diff.**
  - `DiffTab.tsx:18-63`: `showComments` state at `:22-23`, set to true after posting at `:36`, toggle shown only when there are comments at `:46-55`.
  - `DiffViewer.tsx:14-32` has 2 other consumers (skills `VersionPanel.tsx:10`, `src/test/smoke.test.tsx:26-37`), so every addition must be optional.
  - `FileCard.tsx:33-96`: `AUTO_EXPAND_MAX_LINES` rule at `:35-37` (`constants.ts:4` = 200), thread partition at `:43-49`, comment counter at `:67-74`, outdated block at `:91`.
  - `comments.ts`: `lineKey` at `:34`, `keysForLine` at `:63-74`, `partitionThreads` at `:89-106`, `cs.thread` at `:133-138`, outdated styles at `:158-172`.
  - `CodeLine.tsx:69-73` renders threads; `OutdatedComments.tsx:10-20`.
- **FindingCard.**
  - Lives at `.../pulls/[number]/_components/FindingCard/` (`FindingCard.tsx`, `constants.ts`, `helpers.ts`, `styles.ts`, `index.ts`, `FindingCard.test.tsx`).
  - It is already collapsible: `expanded` state at `:42`, header click at `:50`.
  - Its only importer is `FindingsPanel.tsx:9`, which wires `useFindingAction` at `:22`, `:70-82`.
- **Hooks.**
  - `reviewKeys` at `lib/hooks/reviews.ts:18-21`; `usePrReviews` at `:69-77`; `useFindingAction` at `:130-152` (invalidates `reviewKeys.byPr`).
  - Own-root key pattern: `lib/hooks/intent.ts:9-24`, with its test at `query-keys.test.tsx:104-114`.
  - `onRunDone` at `usePrDetail.ts:63-68`, test at `usePrDetail.test.tsx:34-45`.
  - `PrDetailView.tsx:101-103` renders `DiffTab`; `reviews` is already available there (`:25`).
- **UI building blocks.**
  - `SEV` at `vendor/ui/primitives/tokens.ts:6-14`, which includes INFO. The shared `Severity` enum has no INFO (`contracts/findings.ts:11`).
  - `severityRank` at `lib/findings-severity.ts:9-11`.
  - `Chip` sets `aria-pressed` itself (`vendor/ui/primitives/Chip.tsx:22-25`). Segmented pattern: `VersionPanel.tsx:64-71`.
  - Header-row pattern: `ReviewRunAccordion.tsx:59-67`.
  - `usePrContext` throws outside its provider (`pr-context.tsx:23-27`).
- **i18n.** `prReview.smartDiff` at `client/messages/en/prReview.json:65-74`; `diff.*` at `:182-186`; `prReview` is already in `CLIENT_NAMESPACES` (`src/i18n/client-messages.ts:9`).
- **e2e.**
  - Flow 02 clicks `--name "Show 2 findings"` (`02-repo-pulls-detail.flow.json:10`), a substring match.
  - Flows 02/04/05/09 click the text "Add rate limiting to public API endpoints".
  - Flow 11 clicks "Add per-tenant rate-limit overrides".
  - No server test asserts an exact PR count: `integration.it.test.ts:125-130` uses `>0`/equality, and `reviews.it.test.ts` uses fresh repos.

## Decisions
- **Server module `server/src/modules/smart-diff/`.**
  - Files: `constants.ts` (display order `SMART_DIFF_ROLE_ORDER` + match-order `CLASSIFY_RULES` as glob strings, matching the spec table one-to-one), `classify.ts`, `helpers.ts`, `ports.ts`, `service.ts`, `routes.ts`.
  - No repository and no container getter. The service gets `container.pullsRepo` and `container.reviewRepo` in `routes.ts` (precedent `pulls/routes.ts:20-26`).
  - Rejected: a smart-diff repository that reads `pr_files`/`reviews` itself (a second owner of foreign tables).
- **Ports are narrow `Pick`s of existing ports.** `SmartDiffPullsPort = Pick<PullsPort,'findPull'|'storedDetail'>` and `SmartDiffReviewsPort = Pick<ReviewsPort,'reviewsForPull'>`, imported from `../pulls/ports.js` / `../reviews/ports.js`. Precedent: `reviews/ports.ts:15-18` imports other modules' `ports.ts`. Rejected: a new `PullsPort.storedFiles` method (storedDetail's extra commits query is acceptable).
- **The classifier lives in the Application ring** (`classify.ts` imports only `./constants.js` + `import type { SmartDiffRole }`), so L08 can import `smart-diff/classify.ts` directly (not a barrel or repository). Rejected: `domain.ts` (`domain-is-pure` would forbid importing `constants.ts`).
- **Glob semantics** (a small `globToRegExp` in `classify.ts`, no dependency):
  - a pattern without `/` matches the basename at any depth;
  - a pattern with `/` is anchored at the repo root;
  - `**` matches zero or more segments, `*` matches inside one segment;
  - the generated regexes are linear (no nested quantifiers).
  - `dist/` and `build/` are written `**/dist/**` / `**/build/**` (owner decision 2026-12-01), so they match at any depth; `docs/**` and `e2e/**` stay root-anchored. The table test pins both.
- **`latestFindingsPerAgent(reviews)`** is a pure function in `smart-diff/helpers.ts`, mirrored client-side in `DiffTab/helpers.ts`.
  - It keeps only `kind==='review'`.
  - Per `agent_id` it keeps the review with the greatest `created_at` (ties: first). It does not rely on input order.
  - `agent_id: null` (seeded or legacy reviews) is one bucket.
  - Dismissed and accepted findings are kept.
- **`buildSmartDiff(files, findings)`** is a pure function in `smart-diff/helpers.ts`.
  - Always returns five groups in `SMART_DIFF_ROLE_ORDER`.
  - Within a group, files keep input order.
  - `finding_lines` holds the unique ascending `start_line` values of findings whose `file === path`.
  - `split_suggestion = {too_big:false, total_lines:Σ(add+del), proposed_splits:[]}`.
  - `pseudocode_summary` is omitted.
- **The client groups the PR detail's `files`** (they carry the patches) by `path → role` taken from the smart-diff response.
  - Within a group, files follow the PR-detail order, which is the same order Original order uses.
  - A path missing from the response falls into `core`.
  - While smart-diff is loading or has failed, Smart order renders the flat list.
  - Rejected: rendering the server's file order (storedDetail has no order).
- **Data sources.**
  - Group counters and file dots come from the server's `finding_lines` (they update when the smart-diff query is invalidated after a run).
  - Inline cards come from `latestFindingsPerAgent(reviews)` on the client.
  - Both sides use the same rule, and both helpers are table-tested.
- **The diff-viewer stays hook-free for findings.**
  - New optional prop `findings?: DiffFindingApi` = `{ byPath: ReadonlyMap<string, FindingRecord[]>; flagged: ReadonlySet<string>; show: boolean; pending: boolean; onAction(f, action): void; fileHref?(f): string | undefined }`.
  - `DiffTab` builds it with `useFindingAction` + `usePrContext`.
  - The diff-viewer imports `FindingCard` from `@/components/finding-card` (components → components is allowed).
- **`partitionThreads` is generalised.** It becomes `partitionByKey<T>(items, keyOf, renderedKeys)` in `comments.ts`; `partitionThreads` turns into a one-line wrapper (keeps `comments.test.ts` green). Findings are keyed with `lineKey('RIGHT', f.start_line)`.
- **Line decoration.**
  - The severity bar and the line label (most severe on the line, via `severityRank`, INFO last) always show.
  - Finding cards and the end-of-file "outside the patch" block follow the comment toggle.
  - Line labels are not CSS-uppercased.
- **Comment toggle.**
  - State is `showOverride: boolean | null`, and `showComments = showOverride ?? findings.length > 0`. No effect.
  - Posting a comment sets the override to `true`.
  - The toggle is visible when there are comments or findings.
  - The label count is GitHub comments + selected findings.
- **Local state.** The order toggle and group collapse are local `useState` (Smart order is the default; `docs`/`boilerplate` start collapsed). See the exception in Skills check.
- **Seed #484** in a new `server/src/db/seed-smart-diff.ts`.
  - 6 patched files, in this insertion ("GitHub") order: `pnpm-lock.yaml`, `docs/webhooks.md`, `src/webhooks/retry.test.ts`, `src/webhooks/index.ts`, `src/webhooks/retry.ts`, `src/webhooks/dispatch.ts`.
  - One `kind='review'` review with **3** findings, which keeps flow 02's "Show 2 findings" unique: CRITICAL and WARNING on added lines of `retry.ts`, and one SUGGESTION on a `dispatch.ts` line outside its hunk.
  - A ready `pr_intent` row, so opening #484 never starts a derivation or a poll. `intentModel` is exported from `seed-intent.ts`.
  - Title: "Retry failed webhook deliveries with backoff".

## Constraints
- Not a monorepo: `server/` and `client/` use pnpm; `reviewer-core/` and `e2e/` use npm. reviewer-core is untouched.
- `@devdigest/shared` is edited only in `server/src/vendor/shared`, then synced from the repo root with `rsync -a --delete server/src/vendor/shared/ client/src/vendor/shared/`. The implementer never edits `client/src/vendor/shared/**` by hand. The client may only `import type` from it (client INSIGHTS 2026-11-27).
- No DB migration, no new dependency, no change to `server/package.json`.
- Onion: the route stays thin (`getContext → service.forPull → return`). No Drizzle, Fastify or Node I/O in `smart-diff/*` except `routes.ts` (onion-architecture rings; layer check).
- DB tests are `*.it.test.ts` and need Docker; run them with `TESTCONTAINERS_RYUK_DISABLED=true`.
- Client tiers: `vendor ← lib ← components ← app`. `src/components/*` never imports from `src/app/` (frontend-ui-architecture §map).
- e2e flows use only seeded data with no LLM call (e2e/AGENTS.md "Do not touch").

**Gates** (referenced by the steps):
- **S** (cwd `server`), all of:
  - `pnpm typecheck`
  - `pnpm exec tsc --noEmit -p tsconfig.test.json`
  - `pnpm exec vitest run --exclude '**/*.it.test.ts'`
  - layer check `pnpm exec depcruise src ../reviewer-core/src --config ../.claude/skills/onion-architecture/assets/depcruise.cjs --ignore-known ../.claude/skills/onion-architecture/assets/known-violations.json` exits 0
- **S-IT** (cwd `server`, Docker): `TESTCONTAINERS_RYUK_DISABLED=true pnpm exec vitest run .it.test`.
- **C** (cwd `client`): `pnpm typecheck` · `pnpm lint` · `pnpm test`.
- **M** (repo root): `diff -r server/src/vendor/shared client/src/vendor/shared` prints nothing.
- **E** (cwd `e2e`): `npm run typecheck` · `npm run e2e:hermetic`.

## Insights applied
- **server 2026-11-27 (serializer drops unknown keys and fills defaults)** → the response goes through `schema.response {200: SmartDiffResponse}`. Every field the UI reads is in the contract; `pseudocode_summary` stays absent.
- **server 2026-11-21 (PR list = newest single review)** → the PR list is not changed. The per-agent rule is new to smart-diff (see Risks).
- **server 2026-11-21 (`setupRepoAndPr` makes #482 in a fresh repo)** and **2026-11-28 (app tests use `overrides.*`)** → the IT test builds its own repo/PR with `buildTestApp`.
- **server 2026-11-27 (seed writes directly; keep `seed-data.test.ts` green)** → #484 follows the `seed-intent.ts` transaction + guard pattern; intents use `onConflictDoNothing`.
- **server 2026-11-27 (Ryuk race)** → S-IT runs with `TESTCONTAINERS_RYUK_DISABLED=true`.
- **server 2026-11-26 (supersedes: `tsconfig.test.json`)** → gate S type-checks the tests.
- **client 2026-11-27 (runtime shared import breaks Next)** → `import type` only; role metadata is a client constant keyed by `SmartDiffRole`.
- **client 2026-11-21 (`components/*` must not import route folders)** → FindingCard is promoted before the diff-viewer uses it.
- **client 2026-11-27 (clickable rows hold sibling buttons)** → the group header is a `div onClick` + a real `<button aria-expanded>` with `stopPropagation`, as in `ReviewRunAccordion.tsx:59-67`.
- **client 2026-11-27 (sibling query keys)** → `smartDiffKeys` is its own root, checked in `query-keys.test.tsx`.
- **client 2026-11-27 (`renderWithProviders`; `vi.mock` per hook module)** → DiffTab tests mock `@/lib/hooks/{pulls,smart-diff,reviews}` and wrap in `PrProvider`.
- **client 2026-11-27 (`set-state-in-effect` lint)** → the comment-toggle default is derived from an override, never set in an effect.
- **client 2026-11-21 (status tags are lowercase)** → tests query `/^dismissed$/i`.
- **client 2026-11-27 (supersedes: no unit text in helpers)** → `● {count}` lives in `prReview.json`.
- **e2e 2026-11-21 (`wait --text` sees the rendered, transformed text)** → no `text-transform` on group or line labels.
- **e2e 2026-11-28 (`--name` is a substring match)** → #484 has 3 findings; button names "Boilerplate" and "Original order" are unique on the page.
- **e2e 2026-11-21 (wait for the row text before clicking)** → flow 12 waits for the #484 title.
- **root 2026-11-21 (shared drift)** → gate M after Step 1.
- **root 2026-11-29 (worktrees have no `node_modules`)** → test-writer runs in the main checkout.
- **root 2026-11-27 (a blocked `gh pr create` cancels the whole Bash call)** → never chain it with other commands.

## Skills check
| Skill | Files | Rules that shape the steps | Exceptions |
|---|---|---|---|
| onion-architecture | `server/src/modules/smart-diff/*`, `modules/index.ts`, `db/seed*.ts`, `server/test/smart-diff-*.ts` | inside-out order (contract → ports → service → route); ports use domain types only; route parse → service → return; fakes per port in unit tests; layer check exits 0 | service built in `routes.ts` (existing precedent); no new container getter, because the real implementations are the existing `pullsRepo`/`reviewRepo` |
| zod | `vendor/shared/contracts/brief.ts`, `smart-diff/routes.ts` | enum for a fixed set; `IdParams` uuid params; response schema from the shared contract; `z.infer` types | — |
| typescript-expert | server + client src | `as const satisfies readonly SmartDiffRole[]`; `Record<SmartDiffRole, …>` for exhaustiveness; no `any`; explicit return types on exported helpers | — |
| fastify-best-practices | `smart-diff/routes.ts`, `modules/index.ts` | `withTypeProvider<ZodTypeProvider>()`; `schema.params` + `schema.response`; errors through `NotFoundError` → envelope | — |
| drizzle-orm-patterns | `server/src/db/seed-smart-diff.ts`, `seed.ts`, `seed-intent.ts` | one transaction per seeded PR; `.returning()` checks; `onConflictDoNothing` for intents | — |
| postgresql-table-design | none (no schema or migration) | — | — |
| frontend-ui-architecture | all `client/src/**` changes | promote FindingCard on the second consumer to `src/components/finding-card/`; queries in `lib/hooks/smart-diff.ts` with key factory + `queryOptions`; pure logic in `helpers.ts` with tests; strings in `prReview.json`; colours from CSS vars/`SEV`; `index.ts` one-line named re-export; nesting ≤ 2 | — |
| react-best-practices | `*.tsx` in DiffTab, diff-viewer, finding-card | derive, don't store (toggle default, groups, counters); no `renderX()`; stable keys (`path`, `finding.id`); `count > 0 &&` | order/collapse state is local, not URL params: view-only, not shareable, and it keeps the `?tab` plumbing untouched. Inline style objects in `styles.ts` follow the house convention, not Tailwind |
| next-best-practices | `client/src/app/**` (DiffTab, PrDetailView) | `'use client'` leaves only; no new route or server code | — |
| react-testing-library | `*.test.tsx`, `helpers.test.ts` | 1–3 flow tests per component; `user` from `renderWithProviders`; role/text queries; mock hooks at the module boundary | — |

## PR slicing
Single PR: branch `feat/m3-smart-diff` (already checked out), Steps 1–13 in order. Each step leaves the repo type-checking. Commit and PR are main-session or human actions, after `pr-self-review`.

## Steps
### Step 1. Extend `SmartDiffRole` (module: server → client copy)
- Files: modify `server/src/vendor/shared/contracts/brief.ts:81` and `server/test/contracts.test.ts:116-127`; sync the client copy.
- Change:
  - `z.enum(['core','tests','wiring','docs','boilerplate'])`; shapes are unchanged.
  - Then run from the repo root: `rsync -a --delete server/src/vendor/shared/ client/src/vendor/shared/`.
- Skills: zod, typescript-expert, onion-architecture.
- Tests: in `contracts.test.ts`, `SmartDiff.parse` accepts all five roles and rejects `'misc'`.
- Done when:
  - `client/src/vendor/shared/contracts/brief.ts` changed only through the rsync command;
  - the contract test covers all five roles plus one rejection;
  - gates S, M and C (`pnpm typecheck`) pass.

### Step 2. Classifier constants + `classifyFile` (module: server) [TDD]
- Files: create `server/src/modules/smart-diff/{constants.ts,classify.ts}` and `server/test/smart-diff-classify.test.ts`.
- Change:
  - `constants.ts` exports:
    - `SMART_DIFF_ROLE_ORDER = ['core','tests','wiring','docs','boilerplate'] as const satisfies readonly SmartDiffRole[]`;
    - `CLASSIFY_RULES: readonly { role: SmartDiffRole; globs: readonly string[] }[]` in spec order (boilerplate, tests, wiring, docs), with the spec's patterns verbatim (`**/*.test.ts(x)` written as two globs). `core` is the fallback.
  - `classify.ts`: `globToRegExp` (internal, semantics in Decisions; regexes compiled once at module load) and `export function classifyFile(path: string): SmartDiffRole`. First match wins.
- Skills: onion-architecture, typescript-expert, zod (`*schema*` glob does not apply; listed for the enum type).
- Tests (test-writer, written first):
  - A `it.each` table of about 35 rows: every pattern in the spec table at root and nested depth where it applies.
  - The three pinned cases: `src/__tests__/__snapshots__/x.snap`→boilerplate, `.claude/skills/security/SKILL.md`→wiring, `e2e/README.md`→tests.
  - Plus `src/config.ts`→core, `client/vitest.config.ts`→wiring, `src/webhooks/index.ts`→wiring, `package.json`→core, `server/dist/app.js`→boilerplate and `dist/app.js`→boilerplate (any-depth dist), `server/docs/x.ts`→core (root-anchored docs/**).
  - A 10 000-char path classifies in < 50 ms (no ReDoS).
  - `SMART_DIFF_ROLE_ORDER` equals the five roles in display order.
- Done when:
  - the table test was red before `classify.ts` existed and is green now;
  - `classify.ts` imports only `./constants.js` and `import type` from `@devdigest/shared`;
  - gate S passes.

### Step 3. `latestFindingsPerAgent` + `buildSmartDiff` (module: server) [TDD]
- Files: create `server/src/modules/smart-diff/helpers.ts` and `server/test/smart-diff-helpers.test.ts`.
- Change: the two pure functions in Decisions. Signatures:
  - `latestFindingsPerAgent(reviews: Pick<ReviewRecord,'agent_id'|'kind'|'created_at'|'findings'>[]): FindingRecord[]`;
  - `buildSmartDiff(files: Pick<PrFile,'path'|'additions'|'deletions'>[], findings: Pick<FindingRecord,'file'|'start_line'>[]): SmartDiff`, using `classifyFile`.
- Skills: onion-architecture, typescript-expert.
- Tests (first):
  - selection: two agents × two reviews give only the newest per agent; a newer `summary` review is ignored; the `null` agent is its own bucket; dismissed findings are kept; shuffled input gives the same result; no reviews gives `[]`;
  - build: empty files give five empty groups in order; `finding_lines` is deduped and sorted; a finding for a path not in the PR is ignored; `total_lines` is the sum; group order follows input order; `SmartDiff.parse(result)` succeeds.
- Done when: both tables were red first and are green now; gate S passes.

### Step 4. Ports + `SmartDiffService` (module: server) [TDD]
- Files: create `server/src/modules/smart-diff/{ports.ts,service.ts}` and `server/test/smart-diff-service.test.ts`.
- Change:
  - `ports.ts`: `SmartDiffServiceDeps { pulls: Pick<PullsPort,'findPull'|'storedDetail'>; reviews: Pick<ReviewsPort,'reviewsForPull'> }`.
  - `service.ts`: `forPull(workspaceId, prId): Promise<SmartDiff>`.
    - `findPull` returning null throws `NotFoundError('Pull request not found')` (`platform/errors.js`).
    - Otherwise it runs `Promise.all([storedDetail, reviewsForPull])` → `buildSmartDiff(files, latestFindingsPerAgent(reviews))`.
- Skills: onion-architecture, typescript-expert.
- Tests (first, in-memory fakes): a foreign PR rejects with `NotFoundError` and `reviewsForPull` is not called; a happy path composes files + latest-per-agent findings; a PR with no reviews has every `finding_lines` empty.
- Done when: the tests pass; `service.ts`/`ports.ts` import no `db/`, adapter, repository or Fastify module; gate S passes.

### Step 5. Route `GET /pulls/:id/smart-diff` + registry (module: server)
- Files: create `server/src/modules/smart-diff/routes.ts` and `server/test/smart-diff.it.test.ts`; modify `server/src/modules/index.ts:12,27-39` (import + `smartDiff` entry; update the `:24` comment).
- Change: the route has `schema: { params: IdParams, response: { 200: SmartDiffResponse } }`. The handler is `getContext → service.forPull(workspaceId, req.params.id)`. The service is built once per plugin from `container.pullsRepo` / `container.reviewRepo`.
- Skills: fastify-best-practices, zod, onion-architecture, typescript-expert.
- Tests (IT, `buildTestApp`):
  - Setup: `seed()`, then a fresh repo + PR with one file per role. `overrides.llm` = `MockLLMProvider` for `openai`/`anthropic`/`openrouter`. `overrides.github` = a proxy that throws on any method (pattern from `forbiddenLlm`, `test/helpers/app.ts:25-32`).
  - Before any review: 200; `SmartDiff.parse` passes; 5 groups in order; every `finding_lines` is `[]`.
  - Insert reviews: agent A old (line 5), agent A new (lines 7, 7, 3 + one dismissed on 11), agent B (line 9 on another file), a newer `summary` review (line 99). Expect `[3,7,11]` and `[9]`.
  - A PR in a second workspace gives 404; a random uuid gives 404; `not-a-uuid` gives 400.
  - Every mock LLM has `calls.length === 0`, and the GitHub proxy was never hit.
- Done when:
  - those assertions pass;
  - `routes.ts` imports no `db/`, adapters or repository;
  - gates S and S-IT pass.

### Step 6. Seed demo PR #484 (module: server)
- Files: create `server/src/db/seed-smart-diff.ts` and `server/test/seed-smart-diff.it.test.ts`; modify `server/src/db/seed.ts:13,19-41,193-194` (call `seedSmartDiffDemo` after `seedIntentDemo`; update the doc comment) and `server/src/db/seed-intent.ts:47` (export `intentModel`).
- Change:
  - #484 as in Decisions: `filesCount: 6`, additions and deletions equal to the patch sums, `headSha` constant `PR_484_HEAD_SHA`, one commit, one review (`agentId: null`, `verdict: 'request_changes'`, score set) with 3 findings.
  - The `retry.ts` findings sit on `+` lines.
  - The `dispatch.ts` finding is on a line outside its single hunk.
  - A ready `pr_intent` row with `onConflictDoNothing`.
  - The PR insert is idempotent: one transaction plus an `!existing` guard.
- Skills: drizzle-orm-patterns, onion-architecture, typescript-expert.
- Tests (IT):
  - every #484 file has a patch with `@@`;
  - `classifyFile` over its paths yields all five roles;
  - the two `retry.ts` findings land on added new-side lines, computed from the stored patch inside the test;
  - the `dispatch.ts` finding is not inside its hunk;
  - seeding twice leaves one PR, one review and one intent row;
  - `GET /pulls/:id/smart-diff` for #484: core `● 2` (two core files with non-empty `finding_lines`), all other groups 0, zero LLM calls;
  - `GET /pulls/:id/intent` returns `ready`.
- Done when: those pass; `seed-data.test.ts` stays green; gates S and S-IT pass.

### Step 7. Promote `FindingCard` to `src/components/finding-card/` (module: client)
- Files:
  - move `client/src/app/repos/[repoId]/pulls/[number]/_components/FindingCard/{FindingCard.tsx,constants.ts,helpers.ts,styles.ts,index.ts,FindingCard.test.tsx}` → `client/src/components/finding-card/` (same file names);
  - modify `FindingsPanel/FindingsPanel.tsx:9` to `import { FindingCard } from "@/components/finding-card"`;
  - delete the old folder.
- Change: move only, with no behaviour change. Imports inside the folder stay relative; anything outside uses `@/`.
- Skills: frontend-ui-architecture, react-best-practices, react-testing-library, typescript-expert.
- Tests: the moved `FindingCard.test.tsx` passes unchanged. Add one flow: a card rendered expanded shows the rationale; clicking the title collapses it to one line (rationale gone, title still visible).
- Done when:
  - no file under `client/src` imports `_components/FindingCard`;
  - `client/src/components/finding-card/` imports nothing from `src/app/`;
  - gate C passes.

### Step 8. Smart-diff data hook + run invalidation (module: client)
- Files: create `client/src/lib/hooks/smart-diff.ts`; modify `PrDetailView/usePrDetail.ts:63-68`, `PrDetailView/usePrDetail.test.tsx` and `client/src/lib/hooks/query-keys.test.tsx`.
- Change:
  - `smartDiffKeys = { all: ["smart-diff"], byPr }`.
  - `prSmartDiffOptions` (`api.get<SmartDiffResponse>(`/pulls/${prId}/smart-diff`)`).
  - `useSmartDiff(prId)` with `enabled: !!prId`.
  - `onRunDone` also invalidates `smartDiffKeys.byPr(prId)`.
- Skills: frontend-ui-architecture, react-best-practices, typescript-expert, react-testing-library.
- Tests:
  - `usePrDetail.test`: `onRunDone` calls `invalidateQueries({ queryKey: smartDiffKeys.byPr("pr-uuid") })`;
  - `query-keys.test`: invalidating `pullKeys.all`/`runKeys.all`/`reviewKeys.all` leaves the smart-diff key alone.
- Done when: those tests pass; gate C passes.

### Step 9. DiffTab pure helpers (module: client) [TDD]
- Files: create `client/src/app/repos/[repoId]/pulls/[number]/_components/DiffTab/{helpers.ts,helpers.test.ts,constants.ts}`.
- Change:
  - `latestFindingsPerAgent(reviews: ReviewRecord[]): FindingRecord[]`, the same rule as Step 3.
  - `findingsByPath(findings): Map<string, FindingRecord[]>`.
  - `flaggedPaths(smartDiff?): Set<string>` (paths with non-empty `finding_lines`).
  - `groupFilesByRole(files: PrFile[], smartDiff?)`, returning `{ role, files: PrFile[], flaggedCount }[]` or `null` when there is no smart-diff. It follows server group order, drops empty groups, files keep PR-detail order, and unknown paths go to `core`.
  - `hasReview(reviews)`, true when any review has `kind==='review'`.
  - `constants.ts`: `ROLE_META: Record<SmartDiffRole, { labelKey; descriptionKey; color }>` (colours `var(--accent)`, `var(--ok)`, `var(--violet)`, `var(--info)`, `var(--text-muted)`) and `COLLAPSED_BY_DEFAULT: ReadonlySet<SmartDiffRole>` = docs, boilerplate.
- Skills: frontend-ui-architecture, typescript-expert, react-testing-library (test file).
- Tests (first): the same selection table as Step 3, ported; grouping hides empty groups, keeps PR order inside a group, and puts an unknown path in core; `flaggedCount` counts files, not findings; no smart-diff gives `null`.
- Done when: the tables were red first and are green now; gate C passes.

### Step 10. Findings inside the diff-viewer (module: client)
- Files:
  - modify `client/src/components/diff-viewer/{comments.ts,FileCard/FileCard.tsx,CodeLine/CodeLine.tsx,DiffViewer/DiffViewer.tsx,index.ts,styles.ts,comments.test.ts}`;
  - create `diff-viewer/findings.ts` (`DiffFindingApi`, `partitionFindings`, `mostSevere`), `diff-viewer/FindingComments/{FindingComments.tsx,index.ts}`, `diff-viewer/OutsidePatchFindings/{OutsidePatchFindings.tsx,index.ts}` and `diff-viewer/FileCard/FileCard.test.tsx`;
  - add `prReview.smartDiff.{hasFindings,lineLabel.CRITICAL|WARNING|SUGGESTION|INFO,outsidePatchTitle}` to `client/messages/en/prReview.json`.
- Change:
  - `partitionByKey<T>` generalises `comments.ts:89-106`; `partitionThreads` wraps it.
  - `DiffViewer` and `FileCard` accept an optional `findings?: DiffFindingApi`.
  - `FileCard`:
    - shows a dot next to the path when `flagged.has(path)`: a `span` with `role="img"` + `aria-label={t("smartDiff.hasFindings")}`, separate from the comment counter at `:67-74`;
    - partitions the file's findings against the rendered keys;
    - passes per-line findings to `CodeLine`;
    - renders `OutsidePatchFindings` after `OutdatedComments` when `findings.show`;
    - root gets `data-diff-file={path}`.
  - `CodeLine` with findings: a left bar coloured by `SEV[mostSevere].c`; a right label `t("smartDiff.lineLabel.<SEV>")` (blocker/warning/suggestion/info); when `show`, a `FindingComments` list of `<FindingCard defaultExpanded pending onAction fileHref />` in the `cs.thread` rail.
  - With no `findings` prop, the output is unchanged (skills `VersionPanel` and `smoke.test.tsx` stay green).
- Skills: frontend-ui-architecture, react-best-practices, react-testing-library, typescript-expert.
- Tests:
  - `comments.test.ts` adds a `partitionByKey` case;
  - `FileCard.test.tsx` (RTL), one flow: a file with one finding on an added line and one outside the patch shows the dot (`getByRole("img", { name: "Has findings" })`), the `blocker` label, the card title under the line, and the outside block title. Clicking Accept calls `onAction(f, "accept")`. With `show:false`, both cards are gone but the label stays.
  - a second test: without `findings`, there is no dot and no label.
- Done when:
  - those pass;
  - `diff-viewer/*` calls no data hook (`@/lib/hooks/*` is not imported);
  - colours come only from `SEV` or CSS vars;
  - gate C passes.

### Step 11. Grouped Files changed tab (module: client)
- Files:
  - modify `DiffTab/DiffTab.tsx`, `DiffTab/DiffTab.test.tsx` and `PrDetailView/PrDetailView.tsx:101-103` (pass `reviews`);
  - create `DiffTab/{OrderToggle.tsx,useDiffFindings.ts,styles.ts}` and `DiffTab/_components/SmartDiffGroup/{SmartDiffGroup.tsx,index.ts,styles.ts}`;
  - add `prReview.smartDiff.{testsLabel,docsLabel,<role>Description ×5,order.label,order.smart,order.original,filesWithFindings ("● {count}"),filesWithFindingsAria,noReviewYet}` to `client/messages/en/prReview.json`.
- Change:
  - `useDiffFindings(prId, reviews)`: `useFindingAction` + `usePrContext` (`githubBlobUrl` like `FindingsPanel.tsx:76-80`). It returns `{ selected, byPath }` and builds the `onAction` with `prId`.
  - `DiffTab`: `useSmartDiff(prId)`; `order` state defaults to `"smart"`; `showOverride` state; `showComments = showOverride ?? selected.length > 0`.
  - The toolbar holds `OrderToggle` (`div role="group"` + two `Chip`s) and the comment toggle (visible when comments + findings > 0; label count = both).
  - `noReviewYet` note when `!hasReview(reviews)`.
  - Smart order maps `groupFilesByRole(...)` to `SmartDiffGroup`, falling back to the flat `DiffViewer` when it is `null`. Original order renders the flat `DiffViewer files={files}`. Both pass `commenting` and `findings`.
  - `SmartDiffGroup` (`data-smart-diff-role={role}`):
    - a sticky (`position: sticky; top: 0`, background, z-index) `div onClick` header holding a `<button type="button" aria-expanded>` (chevron + label, `stopPropagation`), the description, `● N` (only when a review exists; `aria-label` from `filesWithFindingsAria`) and `{count} files`;
    - `useState(!COLLAPSED_BY_DEFAULT.has(role))`;
    - the body is `<DiffViewer>` for the group's files.
- Skills: frontend-ui-architecture, react-best-practices, next-best-practices, react-testing-library, typescript-expert.
- Tests (RTL, `renderWithProviders` + `PrProvider`, mocked hooks):
  1. Smart order flow:
     - headers appear in order Core → Tests → Wiring → Docs → Boilerplate;
     - an empty role is absent;
     - the Boilerplate button has `aria-expanded="false"`, and its file path is hidden until clicked;
     - Core shows `● 1` and `2 files`;
     - the inline finding title is visible because comments start shown;
     - "Hide comments (n)" hides it;
     - Accept calls the mocked mutation with `{ findingId, action: "accept", prId }`.
  2. Original order: `aria-pressed` moves; no group headers; files in PR order; the finding is still inline.
  3. No review: the `noReviewYet` note shows, no `●` counter; the existing "titles the diff and keeps GitHub comments hidden until asked" case still passes.
- Done when:
  - those pass;
  - every new string comes from `prReview.json`;
  - no `useEffect` was added;
  - gate C passes.
- Human action: a visual check of the sticky header and severity bar in both themes (agent-browser or the browser).

### Step 12. e2e flow 12 (module: e2e)
- Files: create `e2e/specs/12-pr-smart-diff.flow.json`; modify the coverage table in `e2e/README.md:92-104` (add 12; doc-writer may also fill the missing 08/09 rows).
- Change: the flow runs these steps.
  1. root → `wait --url /pulls` → `wait --text "Retry failed webhook deliveries with backoff"` → click it → `wait --url /pulls/484` → `wait --load networkidle`.
  2. `find role button click --name "Files changed"` → `wait --url tab=diff`.
  3. Group order: `eval` the `[data-smart-diff-role]` order with `assert.stdoutIncludes "core,tests,wiring,docs,boilerplate"`.
  4. Collapsed boilerplate: `eval` that no `[data-diff-file="pnpm-lock.yaml"]` exists (`stdoutIncludes "false"`) → `find role button click --name "Boilerplate"` → `wait --text "pnpm-lock.yaml"`.
  5. `wait --text "● 2"` (the counter).
  6. The dot, using `find role img hover --name "Has findings"`.
  7. `wait --text` the CRITICAL title, then `"blocker"`, then the outside-patch finding title.
  8. `find role button click --name "Original order"` → `eval` that the first `[data-diff-file]` is `pnpm-lock.yaml` and there is no `[data-smart-diff-role]` → `wait --text` the CRITICAL title again.
- Skills: none in the table (e2e AGENTS.md rules apply).
- Done when:
  - flow 12 passes;
  - flows 01–11 pass unchanged (02 still clicks "Show 2 findings"; 05 still sees `src/config.ts`);
  - gate E passes with 12/12.

### Step 13. Docs (module: docs, by doc-writer after plan-verifier)
- Files: create `docs/smart-diff.md` (how it works: classifier rules and glob semantics, the per-agent selection, route, client data flow, Mermaid) and `docs/adr/0003-smart-diff-rule-order.md` (why match order differs from display order; the three pinned cases; root-anchored globs); update `server/README.md` (new route), `docs/README.md` (index) and `e2e/README.md` (if Step 12 left it partial).
- Skills: none in the table.
- Done when: every route, file and constant named in the docs exists in the code; the ADR records the decision and the rejected alternative (`e2e/README.md` → docs).

## Verification
1. Repo root: `diff -r server/src/vendor/shared client/src/vendor/shared` (empty).
2. Server (cwd `server`):
   - `pnpm typecheck`
   - `pnpm exec tsc --noEmit -p tsconfig.test.json`
   - `pnpm exec vitest run --exclude '**/*.it.test.ts'`
   - the layer check (gate S)
   - `TESTCONTAINERS_RYUK_DISABLED=true pnpm exec vitest run .it.test`
3. Client (cwd `client`): `pnpm typecheck` · `pnpm lint` · `pnpm test`.
4. e2e (cwd `e2e`): `npm run typecheck` · `npm run e2e:hermetic`.

## Out of scope / for reviewers
- Out of scope:
  - the spec's "Out" list (pseudocode summaries, real splits, file-rank order, per-repo rules, LLM classification);
  - aligning the PR list FINDINGS column (newest single review) with the per-agent rule;
  - URL-persisted order or collapse state.
- Architecture review hotspots (architecture-reviewer):
  - `smart-diff/ports.ts` reusing `Pick`s of `pulls/ports.ts` and `reviews/ports.ts`;
  - the service constructed in `routes.ts` with no container getter;
  - `classify.ts` in the Application ring as the future L08 import target;
  - `src/components/diff-viewer` importing `src/components/finding-card`;
  - the `partitionByKey` generalisation;
  - the client-side mirror of `latestFindingsPerAgent`, which duplicates a server rule;
  - e2e `data-*` attributes + `eval` reads.
- Security review hotspots:
  - `GET /pulls/:id/smart-diff` workspace scoping through `findPull(workspaceId, …)` (IDOR; foreign-workspace test);
  - uuid param validation;
  - glob-to-regex compilation on author-controlled paths (ReDoS; linear patterns + long-path test);
  - finding rationale/suggestion Markdown now rendered inside the diff (same `Markdown` component as Agent runs);
  - no LLM or GitHub call on view (asserted).

## Risks & open questions
- **Resolved:** `dist/` / `build/` match at any depth (owner chose any-depth on 2026-12-01); `docs/**` / `e2e/**` stay root-anchored. The table test pins both.
- **`package.json` → core** under the spec table. L08 may want it in wiring later.
- **Original order is the PR-detail order.** From GitHub this is GitHub's order. Offline, `storedDetail` has no ORDER BY (`pulls/repository.ts:167`), so it is heap order: insertion order in a fresh DB, which flow 12's Original-order check relies on.
- **Findings on a path that is not among the PR's changed files** are not shown in the diff (still on Agent runs).
- **`onRunDone` fires only while the Agent runs tab is mounted.** Run review switches to that tab (`PrDetailView.tsx:79`). If the user leaves it mid-run, counters refresh on the next fetch, not live (existing behaviour for reviews too).
- **The PR list FINDINGS column and the diff can disagree** after a multi-agent run (newest review vs per agent). Noted for a follow-up.
- **agent-browser locators are unverified.** `find role img hover --name …` for the dot needs checking (`agent-browser find --help`). Fallback: `eval` with `stdoutIncludes`, as Step 12 does for order. Using `eval` for reads is a recorded exception to the e2e locator rule (precedent: flow 09).
- **Sticky headers depend on the scroll ancestor** (AppShell). They break if an ancestor sets `overflow: hidden`. Checked visually in Step 11.
- **Human actions:**
  - record the demo video on a real fork PR (new dependency → `pnpm-lock.yaml`, a flawed core change, a test, a config/barrel, a `.md`), including a live Run review to show counters updating;
  - open the PR from `feat/m3-smart-diff`. Its description must describe the implementation, link the video, list the subagents used (planner, test-writer, implementer, plan-verifier, architecture-reviewer, doc-writer) and list plan-verifier's findings and how they were resolved;
  - run `pr-self-review` before `gh pr create`, and never chain `gh pr create` with other commands.

## Wrap-up
- Docs (doc-writer): `docs/smart-diff.md`, `docs/adr/0003-smart-diff-rule-order.md`, and updates to `server/README.md`, `docs/README.md` and `e2e/README.md` (Step 13).
- `/engineering-insights wrap-up` (main session) · spec Status → done.
