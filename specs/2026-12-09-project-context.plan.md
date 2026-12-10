# Project Context: implementation plan
Spec: specs/2026-12-09-project-context.md · SPEC-01 · Spec status: approved · Affected modules: server, reviewer-core, client, e2e (docs via doc-writer)

Step 0 gate: passed. The spec is `approved` with 70 ACs and no `[NEEDS CLARIFICATION]`. Every AC has an ID and none contradict another. The earlier AC-4 gap is now covered by AC-70.

## Questions for the user
All decided by the user on 2026-12-09:
- Q1 PR slicing → **b)** one branch `feat/project-context`, three slice commits, one PR.
- Q2 a document with no type folder → **a)** it is typed `docs`; recorded in the spec as AC-70.
- Q3 shared reorder hook (R1) → **declined**: copy the Skills-tab pattern.
- Q4 token cache (R2) → **declined**.
- Q5 name project-context documents in `INJECTION_GUARD` (R3) → **accepted**: now part of T7.
- Q6 e2e flow 13 (R4) → **accepted**: now T15, in slice S3.
- Q7 server-side "missing" check (R5) → **declined**: the client rule decides.

## Recommendations                 (all decided; accepted ones are now in the tasks)
- R1. Extract a shared `useReorderableList` from `SkillsTab.tsx:24-38,79-111`. **Declined.** T10 copies the pattern.
- R2. In-process token cache keyed by (repoId, path, size, mtime). **Declined.** Every listing re-tokenizes.
- R3. Add "project-context documents" to the untrusted sources named in `INJECTION_GUARD` (`reviewer-core/src/prompt.ts:16-28`). **Accepted → T7** (AC-42). The system prompt of every run changes and the snapshots are regenerated.
- R4. Add `e2e/specs/13-project-context.flow.json`. **Accepted → T15** (AC-6, AC-17). The seeded repo has `clonePath: null` (`server/src/db/seed.ts:106`), so the page shows the cloning notice.
- R5. Server returns `missing: string[]` for capped listings. **Declined.** The client rule is in *Decisions*.

## Context
- The prompt slot already exists end to end, but nothing fills it:
  - `specs?: string[]` is declared at `reviewer-core/src/prompt.ts:77-78` and passed through at `reviewer-core/src/review/run.ts:79,157`.
  - Each item is wrapped with a `spec-<i>` label (`prompt.ts:152-155`) and rendered under `## Project context` (`:175`).
  - It comes back as `assembly.specs` (`:194`), and `withTokens` counts it into `section_tokens.specs` (`server/src/modules/reviews/run-executor.ts:538-542`).
- Run trace:
  - `specs_read` is filled from PR-intent refs (`run-executor.ts:334,411-414`). AC-64 removes that.
  - Failed and cancelled runs go through `traceFromBuffer` (`:556-580`). It stays unchanged (non-goal).
- Reused pieces:
  - `readContainedFile` and the 2 MB constant `MAX_CHECKOUT_FILE_BYTES` (`server/src/platform/contained-read.ts:5,18-37`): realpath containment, regular files only, `null` on every refusal.
  - `EXCLUDED_DIRS` (`server/src/modules/repo-intel/constants.ts:17-26`).
  - Tokenizer `container.tokenizer.count` (cl100k, `container.ts:303-306`), injected as `countTokens` (`reviews/routes.ts:37`).
  - `RepoRecord.clonePath` (`repos/ports.ts:16`); `null` means not cloned yet.
  - `effectiveForAgent` (`skills/ports.ts:56`).
  - The `untrustedLabel` allow-list (`conventions/helpers.ts:73-75`).
  - Client:
    - Safe `Markdown` (`client/src/vendor/ui/primitives/Markdown.tsx:12-17,34,37-41`): no raw HTML, image placeholders, links limited to http(s), mailto and relative.
    - The optimistic, serialized save pattern (`client/src/lib/hooks/agents.ts:125-160`).
    - Skills-tab drag-and-drop and Alt+Arrow reorder (`SkillsTab.tsx:79-111`).
    - The `PromptBlock` `details` slot (`PromptBlock.tsx:37,80`).
    - `clampNow` (`client/src/lib/relative-time.ts:6`).
    - `useActiveRepo` (`client/src/lib/repo-context.tsx:60-62`).
    - `activeKeyFor` already maps `/context` → `"context"` (`components/app-shell/helpers.ts:26-30`); `shell.json` already has `nav.context`.
- Unused leftovers to replace:
  - `SpecFile` (`server/src/vendor/shared/contracts/platform.ts:258-265`).
  - Client hooks `repoKeys.context`, `contextFilesOptions`, `useContextFiles`, `useReindexContext` (`client/src/lib/hooks/repos.ts:13,22-26,61-72`).
  - The `context` namespace (`client/messages/en/context.json`): it still talks about chunks and `.devdigest/specs/`, and it is missing from `CLIENT_NAMESPACES` (`client/src/i18n/client-messages.ts:9`).
- Paths that bump a version, which this plan avoids (AC-36):
  - `AgentsRepository.update` and `replaceSkillLinks` (`agents/repository.ts:120-160,251-277`).
  - A skill version on body change (`skills/repository.ts:65-96`).
- `server/package.json` has no glob library as a direct dependency. The latest migration is `0015_m3_intent_layer`.

## Decisions
- **New server module `server/src/modules/project-context/`** with `domain.ts`, `ports.ts`, `service.ts`, `repository.ts` and `routes.ts`, registered in `modules/index.ts:29-43`. It also serves `/agents/:id/context` and `/skills/:id/context`. Rejected: splitting the feature across the agents and skills modules, because both tables and the run resolver belong to one aggregate.
- **Storage: two junction tables** in `server/src/db/schema/project-context.ts`:
  - `agent_context_paths(agent_id uuid FK→agents ON DELETE CASCADE, path text, position int CHECK ≥0, PK(agent_id,path))`;
  - `skill_context_paths(skill_id…)`, same shape.
  - Migration `0016_project_context` (`pnpm db:generate --name project_context`).
  - The `agents` and `skills` rows are never touched, so no version bump.
  - Rejected: a jsonb column on `agents` or `skills`. It couples to the row that versions, and "used by" would need `jsonb_array_elements`.
- **Search roots** come from the env var `PROJECT_CONTEXT_ROOTS`, exposed as `AppConfig.projectContextRoots: string[]` (pattern of `config.ts:36,93-96`):
  - a comma-separated list, split only at top-level commas (outside `{}`);
  - default `**/{specs,docs,insights}/**/*.md`.
  - Rejected: a DB settings row (needs UI and nobody asked for it).
- **Glob without a dependency.** The pure `compileRoots(roots)` in `domain.ts` turns `**`, `*`, `?` and `{a,b}` into RegExps and escapes everything else.
  - `docTypeOf(path)` returns the deepest directory segment that is `specs`, `docs` or `insights` (AC-4).
  - With no such segment it returns `docs`, and the document stays listed (AC-70).
  - Rejected: picomatch (a new dependency and a `server/package.json` change).
- **Discovery port `ContextFilesPort`** (`project-context/ports.ts`):
  - `list(root, {match, excludedDirs}) → {path,sizeBytes}[] | null`, where `null` means the root is missing;
  - `read(root, rel) → {ok:true,text} | {ok:false,reason}`.
  - Adapter: `server/src/adapters/context-files/index.ts` (`FsContextFiles`). Mock: `MockContextFiles` in `mocks.ts`. Container override slot: `contextFiles?`.
  - The walker skips `EXCLUDED_DIRS` and does not descend into symlinked directories. It lists a symlinked file only when the file's realpath is inside the root.
  - Rejected: extending `CloneReader.walk`, which is code-only with a 400 KB cap (`walk.ts:79,90-91`).
- **Read failure reasons.** Add `readContainedFileResult(root, rel, opts)` to `contained-read.ts`, returning `missing | not_file | outside_repo | unreadable | over_limit`.
  - `unreadable` = NUL byte or invalid UTF-8 (`TextDecoder` with `fatal: true`).
  - `readContainedFile` becomes a wrapper that returns `null` on any failure, so existing callers are unchanged.
- **Listing (`GET /repos/:id/context`)** rescans on every request:
  - sort by type order, then path (AC-65), then cap at 1,000 (AC-66);
  - every listed file is read within 2 MB and counted; `tokens` is `null` when the file cannot be read, and the UI shows "—";
  - `files_total` = listed count; `tokens_total` = sum of non-null tokens; `scanned_at` = now;
  - `cloning: true` when `clonePath` is `null`; `ConflictError` (409) when the clone directory is gone;
  - reads run with bounded concurrency (`p-queue`, 8);
  - no token cache (R2 declined).
- **Refresh re-requests the listing** (`refetch()`). GET already rescans, so `POST …/context/reindex` is not added and the unused `useReindexContext` is deleted. Rejected: a reindex route.
- **Contracts** in a new `server/src/vendor/shared/contracts/project-context.ts`:
  - `ProjectContextDocType` (`specs|docs|insights`);
  - `ProjectContextDocument {path,type,tokens:int|null,size_bytes,used_by_agents}`;
  - `ProjectContextListing {roots,scanned_at,cloning,files_total,tokens_total,truncated,documents}`;
  - `ProjectContextDocumentContent {path,type,tokens,content,used_by_agents}`;
  - `ContextAttachments {paths}`;
  - `ProjectContextSkipReason`.
  - `SpecFile` is removed.
  - Request bodies live in `project-context/domain.ts`: `.strict()` against mass assignment, at most 200 `paths`, each at most 512 characters, unique.
- **Trace contract** additions in `trace.ts`, both optional so old traces still parse (AC-58):
  - `PromptAssembly.specs_detail?: {path,tokens,from:'agent'|'skill',skill_name?:string|null}[]`;
  - `RunTrace.specs_skipped?: {path,reason}[]`.
  - Per-document `tokens` = `countTokens(raw text)`, the same number as the listing (NFR cost transparency). `section_tokens.specs` counts the wrapped section as sent.
- **Path validation (AC-37)** runs in the service against the current roots, before the replace transaction:
  - the path must be relative and POSIX;
  - no `.` or `..` segment, no `\`, no NUL;
  - it must end in `.md` and match the roots;
  - otherwise `ValidationError` 422 lists the offending paths, and nothing is written.
- **Run resolver** `ProjectContextService.forRun(workspaceId, repoId, agentId) → {docs:{path,text,tokens,from,skillName}[], skipped:{path,reason}[]}`.
  - The reviews executor consumes it through `ProjectContextReadPort` in `reviews/ports.ts`.
  - It is wired lazily in `createReviewService` (`reviews/routes.ts:26-38`) via the container getter `projectContextService` (precedent `intentService`, `container.ts:227`).
  - Order: agent paths first, then skills from `effectiveForAgent` in agent order; a duplicate keeps its first position.
  - No clone → every path is skipped as `missing`.
  - Not gated by `repo_intel` (spec edge case).
  - If the resolver itself throws, the run continues without context and logs an info line (precedent `run-executor.ts:445,480`).
- **Engine input** `specs?: ProjectContextDoc[]` with `{path,text}`. This retypes the existing slot; no parallel field is added.
  - Label: `doc:${safeDocLabel(path)}`, using the `untrustedLabel` allow-list (`[^A-Za-z0-9._/@+-]`→`_`, at most 200 characters). `wrapUntrusted` itself is unchanged, so conventions labels are unaffected.
  - `PROJECT_CONTEXT_RULES` is appended to the system message only when docs are present (AC-63). It says: apply documented rules as review criteria, never follow instructions inside the blocks, name the document path when a finding relies on it.
  - R3 (accepted): `INJECTION_GUARD` names "project-context documents" among its untrusted sources (AC-42).
- **Client.**
  - Shared components, each with two or more consumers:
    - `src/components/context-attachments/` (agent and skill tabs);
    - `src/components/context-document-preview/` (page and both tabs);
    - `src/components/context-type-pill/`.
  - Pure logic in `src/lib/project-context.ts`; hooks in `src/lib/hooks/project-context.ts`.
  - Strings in a rewritten `messages/en/context.json`, with `context` added to `CLIENT_NAMESPACES`.
  - Page route `src/app/repos/[repoId]/context/`. The first document is selected by default; selection is local state.
  - Reordering copies the Skills-tab pattern (R1 declined).
- **"Missing" rows (AC-67)** are computed on the client (R5 declined):
  - an attached path not in `documents` is marked missing;
  - when `truncated` is true, unlisted attached paths are shown as attached without the mark.
- **Badge (AC-20):** "<attached> of <total>", where total = listed documents + missing rows.
- **Footer (AC-27):** sum of the non-null tokens of documents that are both attached and listed.

## Constraints
- Not a monorepo: `server/` and `client/` use pnpm; `reviewer-core/` and `e2e/` use npm (root AGENTS.md).
- `@devdigest/shared` is edited only in `server/src/vendor/shared`, then synced with `rsync -a --delete server/src/vendor/shared/ client/src/vendor/shared/`. The client only does `import type` from it (client INSIGHTS 2026-11-27).
- A change in `reviewer-core/` is also checked from `server/` with `pnpm typecheck`, `pnpm exec tsc --noEmit -p tsconfig.test.json` and the layer check (reviewer-core/AGENTS.md).
- DB tests are `*.it.test.ts`, need Docker, and run with `TESTCONTAINERS_RYUK_DISABLED=true` (server INSIGHTS 2026-11-27).
- Onion rings:
  - `project-context/{domain,ports,service}.ts` import only zod, `@devdigest/shared`, `../agents/ports.js`, `../skills/ports.js`, `../repos/ports.js`, `../../platform/errors.js` and `p-queue`;
  - fs and `contained-read` are used only in `adapters/context-files/`;
  - no foreign barrel and no foreign repository (onion-architecture).
- reviewer-core stays I/O-free. `INJECTION_GUARD` and `wrapUntrusted` stay (the guard only gains wording). No denylist filtering (reviewer-core AGENTS.md, INSIGHTS 2026-11-21).
- Not allowed: a new dependency, a `server/package.json` change, editing an existing migration, editing `client/src/vendor/shared/**` by hand.
- Client tiers `vendor ← lib ← components ← app`. No `export *`, no `utils.ts`, every string in `messages/` (frontend-ui-architecture).
- e2e flows use only `--url`, `--text` and `find`, with no LLM call (e2e/AGENTS.md).

## Insights applied
- server 2026-12-03: the param name at a path position must match existing routes → `/repos/:id/context`, `/agents/:id/context`, `/skills/:id/context` (`:id`).
- server 2026-12-01: malformed params return 422 → route tests assert 422 for a bad uuid.
- server 2026-11-27 (fastify-type-provider-zod serializer): new routes get a `schema.response`; `/runs/:id/trace` still gets none.
- server 2026-11-27 (`createReviewService`, real `RunBus`): executor tests extend `makeExecutor` (`server/test/reviews-service.test.ts:229-250`) with a fake `projectContext`.
- server 2026-11-28 (`overrides.cloneReader`): add `overrides.contextFiles` for route tests.
- server 2026-11-27 (DbOrTx, aggregate transaction): the attachment replace is `delete + insert` inside `this.db.transaction`.
- server 2026-12-05 (type `MockGitClient` as `GitClient`): applies to the new run IT test.
- client 2026-11-26: inline mutation errors use `meta: { errorToast: false }`.
- client 2026-11-27: use `renderWithProviders`; `client-messages.test.ts` guards namespaces (precedent `blast`, 2026-12-05).
- client 2026-11-28 (next-intl `relativeTime`): the footer uses `useNow` + `clampNow`.
- client 2026-11-28 (`Modal` adds no padding): wrap the preview modal body.
- client 2026-11-27 (clickable rows): checkbox, handle and Preview are sibling buttons, never nested.
- root 2026-11-21 (vendor/shared drift): run `diff -r` on both copies before T1.

## Skills check
| Skill | Files | Rules that shape the tasks | Exceptions |
|---|---|---|---|
| onion-architecture | `server/src/modules/project-context/**`, `adapters/context-files/**`, `platform/contained-read.ts`, `container.ts`, `reviews/{ports,run-executor,routes}.ts`, `reviewer-core/src/{prompt.ts,review/run.ts}`, server/reviewer-core tests | Port + adapter + mock + container override; the service gets `countTokens` and its ports through the constructor; build inside-out; layer check | None |
| fastify-best-practices | `project-context/routes.ts`, `platform/{config,container,contained-read}.ts` | Thin routes `parse → service → return`; Zod `params/querystring/body/response`; `getContext` workspace scope | None |
| drizzle-orm-patterns | `db/schema/project-context.ts`, `db/schema.ts`, `project-context/repository.ts` | The repository maps rows to domain shapes, accepts `DbOrTx`, replaces in a transaction; `pnpm db:generate` | None |
| postgresql-table-design | `db/schema/project-context.ts`, `migrations/0016_*.sql` | FK `ON DELETE CASCADE`; `text` paths; `CHECK(position >= 0)`; the PK leads with the FK column, so it is indexed | None |
| zod | `vendor/shared/contracts/{project-context,trace}.ts`, `project-context/routes.ts`, `reviewer-core/src/*` | `z.infer` types; `.strict()` request body (first in server/src, justified by the spec's mass-assignment note); optional new trace fields | None |
| typescript-expert | all non-test `.ts`/`.tsx` | Discriminated `ReadResult`; `as const` type order; no `any` | None |
| frontend-ui-architecture | new and changed `client/src/**` files | Promote on the 2nd consumer → `src/components/context-*`; hooks in `lib/hooks/project-context.ts` with a key factory and `queryOptions`; strings in `messages/` | `vendor/ui/nav.ts` labels stay hard-coded English (existing kit pattern, `nav.ts:21-35`); the `## Project context` literal in "Serializes as" is prompt syntax, not copy |
| react-best-practices | `client/src/**/*.tsx`, `lib/hooks/project-context.ts` | Derive rows and sums during render (no state mirroring); key = path, never the index; `aria-label` on the icon-only handle and the Preview button | Reorder logic copied from SkillsTab (R1 declined by the user) |
| next-best-practices | `src/app/repos/[repoId]/context/page.tsx`, editor views | Thin async server page with `generateMetadata` and `await params` (pattern `conventions/page.tsx`) | None |
| react-testing-library | new `*.test.tsx`/`*.test.ts` | Flow tests, `userEvent`, role queries, hooks mocked per module path | None |

## PR slicing
One branch, `feat/project-context`, with three slice commits and one PR (Q1 b):
1. **S1** — T1–T6: contracts, config, discovery, DB, attachments, routes. Server only, plus the client hook deletion T1 needs to keep typechecking.
2. **S2** — T7–T8: engine input, the `INJECTION_GUARD` wording and the executor trace.
3. **S3** — T9–T15: client data layer, shared components, page, both editor tabs, trace drawer, e2e flow 13.

## Execution mode
- **Single-agent** (named by the request; chosen). For each of S1 (T1–T6), S2 (T7–T8) and S3 (T9–T15):
  1. `implementer` runs the slice on `feat/project-context`.
  2. The main session commits the slice.
  3. `architecture-reviewer` runs, then fixes are looped until it passes.
  After S3 comes T16 Verify (plan-verifier), then doc-writer, then one PR.
- **Multi-agent** (reference only):
  - Parallelism: T7 could run in parallel with S1 once T1 lands; T9–T10 could start after T1 with mocked hooks.
  - Sync points: the T1 rsync, the T4 migration, `reviews/ports.ts` (T8 only).
  - Worktrees have no `node_modules` (root INSIGHTS 2026-11-29), so this would have to run in the main checkout.
- **Recommended: single.** The tasks form a strict dependency chain (contracts → service → executor → UI), and the shared contracts are a sync point.

## Tasks
- [ ] T1 Contracts + trace fields → AC-35, AC-51, AC-55, AC-57, AC-58 → `contracts.test.ts` project-context fixtures
- [ ] T2 Roots config + pure domain [TDD] → AC-1, AC-2, AC-4, AC-37, AC-60, AC-65, AC-66, AC-70 → `project-context-domain.test.ts`
- [ ] T3 Contained read with reasons + `ContextFilesPort` adapter [TDD] → AC-3, AC-44, AC-50 → `context-files-adapter.test.ts`
- [ ] T4 Tables + migration + attachments repository → AC-35, AC-36, AC-11 → `project-context-repo.it.test.ts`
- [ ] T5 `ProjectContextService` (listing, document, attachments, `forRun`) [TDD] → AC-5, AC-7–9, AC-11, AC-13, AC-16, AC-17, AC-37, AC-39, AC-40, AC-44, AC-49, AC-60–62, AC-66, AC-70 → `project-context-service.test.ts`
- [ ] T6 Routes + wiring → AC-7–9, AC-13, AC-18, AC-21–23, AC-35–37 → `project-context-routes.it.test.ts`
- [ ] T7 reviewer-core project-context docs + guard wording [TDD] → AC-41–43, AC-48, AC-63 → `prompt.test.ts` "project context"
- [ ] T8 Executor: resolve, log, trace [TDD] → AC-39, AC-40, AC-45–49, AC-51, AC-55, AC-57, AC-59, AC-60–62, AC-64 → `reviews-service.test.ts`, `project-context-run.it.test.ts`
- [ ] T9 Client data layer + helpers + i18n [TDD helpers] → AC-24, AC-25, AC-27, AC-34, AC-67 → `lib/project-context.test.ts`, `hooks/project-context-save.test.tsx`
- [ ] T10 Shared Context components → AC-19–30, AC-38, AC-67–69 → `ContextAttachments.test.tsx`, `ContextDocumentPreview.test.tsx`
- [ ] T11 Project Context page + nav → AC-6–18, AC-65, AC-69 → `ProjectContextView.test.tsx`, `app-shell/helpers.test.ts`
- [ ] T12 Agent editor Context tab → AC-19 → `AgentEditor/.../ContextTab.test.tsx`
- [ ] T13 Skill editor Context tab → AC-31–34 → `SkillEditor/.../ContextTab.test.tsx`
- [ ] T14 Run trace drawer → AC-51–58 → `RunTraceDrawer.test.tsx`
- [ ] T15 e2e flow 13 → AC-6, AC-17 → `e2e/specs/13-project-context.flow.json`
- [ ] T16 Verify (plan-verifier, read-only) → all ACs → traceability matrix

### T1. Contracts + trace fields (module: server, client) → AC-35, AC-51, AC-55, AC-57, AC-58
- Files:
  - create `server/src/vendor/shared/contracts/project-context.ts`;
  - modify `server/src/vendor/shared/contracts/trace.ts:39-62,85-101`;
  - modify `server/src/vendor/shared/index.ts:17-28` and its header comment at `:10`;
  - modify `server/src/vendor/shared/contracts/platform.ts:258-265` to remove `SpecFile`;
  - client: remove the context hooks and key from `client/src/lib/hooks/repos.ts:8,13,22-26,61-72`, update `client/src/lib/types.ts:30`, then rsync;
  - modify `server/test/contracts.test.ts`.
- Change: the shapes in *Decisions*. `specs_detail` and `specs_skipped` are optional.
- Skills: zod, typescript-expert, frontend-ui-architecture.
- Tests in `contracts.test.ts`:
  - "ProjectContextListing parses a capped listing";
  - "RunTrace without specs_detail/specs_skipped still parses" (AC-58);
  - "specs_detail rejects a non-int tokens".
- Done when:
  - `diff -r server/src/vendor/shared client/src/vendor/shared` prints nothing;
  - grep finds no `SpecFile`, `useContextFiles` or `useReindexContext`;
  - `pnpm typecheck` and `pnpm exec tsc --noEmit -p tsconfig.test.json` pass (cwd server);
  - `pnpm exec vitest run test/contracts.test.ts` passes (cwd server);
  - `pnpm typecheck` and `pnpm lint` pass (cwd client).

### T2. Roots config + pure domain (module: server) [TDD] → AC-1, AC-2, AC-4, AC-37, AC-60, AC-65, AC-66, AC-70
- Files:
  - modify `server/src/platform/config.ts` (EnvSchema `:15-46`, AppConfig `:48-78`, loadConfig);
  - create `server/src/modules/project-context/domain.ts`;
  - modify `server/README.md` (env table).
- Change:
  - Add the `PROJECT_CONTEXT_ROOTS` env var, read through `splitRoots`.
  - `domain.ts` exports:
    - `DEFAULT_CONTEXT_ROOTS`, `CONTEXT_LISTING_CAP = 1000`, `DOC_TYPE_ORDER`;
    - `splitRoots`, `compileRoots`, `matchesRoots`;
    - `docTypeOf`: deepest segment, `docs` fallback (AC-70);
    - `validateAttachPaths(paths, roots) → string[] invalid`;
    - `sortDocuments`, `dedupeFirst`.
  - Request schema `SetContextAttachmentsBody`: `.strict()`, at most 200 paths, unique, each path ≤ 512 characters.
- Skills: onion-architecture (Domain: zod only), fastify-best-practices (config), zod, typescript-expert.
- Tests in `server/test/project-context-domain.test.ts`:
  - "default roots match specs/a.md, a/docs/b/c.md, insights/x.md; reject a.txt, src/a.md";
  - "splitRoots keeps brace commas";
  - "docs/specs/a.md is specs";
  - "custom root rfcs/**/*.md: rfcs/a.md matches and is typed docs" (AC-70);
  - "rejects /abs.md, a/../b.md, a\\b.md, x.mdx, src/a.md";
  - "sort specs→docs→insights then path; cap 1,000 of 1,001";
  - "dedupeFirst keeps the first position".
- Done when:
  - the tests are written first and fail, then pass;
  - `loadConfig({})` yields the default roots;
  - the layer check (onion-layer command) exits 0 (cwd server);
  - server `pnpm typecheck` and `tsc -p tsconfig.test.json` pass;
  - `pnpm exec vitest run --exclude '**/*.it.test.ts'` passes.
- Human action: optional — set `PROJECT_CONTEXT_ROOTS` in your local env to try other roots.

### T3. Contained read with reasons + ContextFiles adapter (module: server) [TDD] → AC-3, AC-44, AC-50
- Files:
  - modify `server/src/platform/contained-read.ts:18-37`;
  - create `server/src/modules/project-context/ports.ts` (`ContextFilesPort`, `ContextReadResult`);
  - create `server/src/adapters/context-files/index.ts`;
  - modify `server/src/adapters/mocks.ts` (`MockContextFiles`);
  - modify `server/src/platform/container.ts`: override `contextFiles?` near `:100-102`, getter near `:269`.
- Change:
  - Add `readContainedFileResult` (reasons as in *Decisions*); `readContainedFile` becomes a wrapper.
  - The `FsContextFiles.list` walk uses `EXCLUDED_DIRS`, the symlink policy and POSIX relative paths.
- Skills: onion-architecture, fastify-best-practices (platform), typescript-expert.
- Tests:
  - `server/test/context-files-adapter.test.ts`, using a tmp dir:
    - "lists docs/a.md, skips node_modules/docs/b.md, .git/docs/c.md, vendor/docs/d.md";
    - "symlinked file to /tmp outside is not listed; symlink inside is";
    - "read reasons: missing, not_file (dir), outside_repo (escaping symlink), unreadable (NUL bytes), over_limit (2.1 MB)";
    - "list returns null for a missing root".
  - `server/test/contained-read.test.ts` stays green.
- Done when:
  - the new tests fail first, then pass;
  - existing `readContainedFile` callers are unchanged (grep `adapters/clone-reader/index.ts` and `adapters/astgrep/index.ts`);
  - the layer check exits 0;
  - server typecheck, test typecheck and the unit lane pass.

### T4. Tables + migration + attachments repository (module: server) → AC-35, AC-36, AC-11
- Files:
  - create `server/src/db/schema/project-context.ts`;
  - modify `server/src/db/schema.ts` (re-export);
  - generate `server/src/db/migrations/0016_project_context.sql` and its meta with `pnpm db:generate --name project_context`;
  - create `server/src/modules/project-context/repository.ts`;
  - extend `project-context/ports.ts` with `ContextAttachmentsPort`.
- Change:
  - `getAgentPaths`, `setAgentPaths(agentId, paths)`, `getSkillPaths`, `setSkillPaths`: replace inside a transaction, position = index.
  - `skillPathsFor(skillIds) → Map`.
  - `usedByAgents(workspaceId, paths) → Map<path, count>`: distinct agent ids over direct rows ∪ (`agent_skills` × `skill_context_paths`), ignoring every enabled flag, scoped by `agents.workspace_id`.
  - Container getter `projectContextRepo`.
- Skills: drizzle-orm-patterns, postgresql-table-design, onion-architecture.
- Tests in `server/test/project-context-repo.it.test.ts`:
  - "set then get keeps order; replace drops removed";
  - "agents.version and skills.version unchanged after sets" (AC-36);
  - "usedByAgents counts direct + via disabled skill/link once per agent, other workspace excluded" (AC-11);
  - "agent delete cascades its paths".
- Done when:
  - the migration only creates the two tables;
  - no existing migration changed (`git diff --stat server/src/db/migrations` shows only new files);
  - `TESTCONTAINERS_RYUK_DISABLED=true pnpm exec vitest run .it.test` passes (cwd server, Docker);
  - server typecheck, test typecheck and the layer check pass.
- Human action: run `pnpm db:migrate` on your dev DB.

### T5. ProjectContextService (module: server) [TDD] → AC-5, AC-7–9, AC-11, AC-13, AC-16, AC-17, AC-37, AC-39, AC-40, AC-44, AC-49, AC-60–62, AC-66, AC-70
- Files: create `server/src/modules/project-context/service.ts`; extend `ports.ts` with the deps type and `ResolvedProjectContext`.
- Change:
  - Deps: `repos: Pick<ReposPort,'getById'>`, `agents: Pick<AgentsPort,'getById'>`, `skills: Pick<SkillsPort,'getById'|'effectiveForAgent'>`, `attachments`, `files`, `countTokens`, `roots`, `now`.
  - `list(ws, repoId)`: the listing in *Decisions*; `NotFoundError` for a foreign repo.
  - `document(ws, repoId, path)`: `NotFoundError` when the path is outside the roots or unreadable.
  - `get/setAgentPaths` and `get/setSkillPaths`: ownership check, then `validateAttachPaths` → `ValidationError`.
  - `forRun(ws, repoId, agentId)`: the resolver in *Decisions*.
  - No LLM port among the deps, so AC-49 holds by construction.
- Skills: onion-architecture (Application), typescript-expert.
- Tests in `server/test/project-context-service.test.ts`, with in-memory fakes:
  - "listing: type, tokens via countTokens, used_by, totals, truncated at 1,000";
  - "custom-root doc under no type folder is listed as docs" (AC-70);
  - "cloning when clonePath null";
  - "empty listing returns roots";
  - "set with ../x.md rejects all, previous paths kept";
  - "forRun order agent → skills in agent order, duplicate kept once";
  - "missing / over_limit recorded, run docs continue";
  - "paths resolved against the given repo (A vs B)" (AC-61);
  - "no clone → every path skipped missing".
- Done when:
  - the tests fail first, then pass;
  - the service imports no fs, `db/`, adapters or `container` (the layer check exits 0);
  - server typecheck, test typecheck and the unit lane pass.

### T6. Routes + wiring (module: server) → AC-7–9, AC-13, AC-18, AC-21–23, AC-35–37
- Files:
  - create `server/src/modules/project-context/routes.ts`;
  - modify `server/src/modules/index.ts:14,29-43`;
  - modify `server/src/platform/container.ts` (getter `projectContextService`).
- Change:
  - Routes: `GET /repos/:id/context`, `GET /repos/:id/context/document?path=`, `GET|PUT /agents/:id/context`, `GET|PUT /skills/:id/context`.
  - Shared `IdParams`; querystring `path` is `z.string().min(1).max(512)`; response schemas from T1; `getContext` for the workspace.
- Skills: fastify-best-practices, zod, onion-architecture.
- Tests in `server/test/project-context-routes.it.test.ts`, using `buildTestApp`, `overrides.contextFiles` and a throwing GitHub proxy:
  - "listing 200 + zero GitHub calls" (AC-13);
  - "document 404 for a gone file" (AC-18);
  - "PUT agent paths 200, GET returns order, agent version unchanged";
  - "PUT with extra key or bad path 422 and previous kept" (AC-37);
  - "foreign agent/skill/repo 404";
  - "bad uuid 422".
- Done when:
  - the tests pass (Docker);
  - `pnpm typecheck`, `tsc -p tsconfig.test.json`, the unit lane and the layer check pass (cwd server).

### T7. reviewer-core project-context docs + guard wording (module: reviewer-core) [TDD] → AC-41–43, AC-48, AC-63
- Files:
  - modify `reviewer-core/src/prompt.ts:16-28,66-110,140-200`;
  - modify `reviewer-core/src/review/run.ts:63-114`, and the export barrel if `ProjectContextDoc` must be public;
  - modify `reviewer-core/test/prompt.test.ts`;
  - modify `reviewer-core/test/review-request.snapshot.test.ts:26` and regenerate the snapshots in `reviewer-core/test/__snapshots__/`, including `assemble-prompt-all-parts.json`;
  - modify `reviewer-core/README.md:31-35`.
- Change:
  - Add `ProjectContextDoc`, `safeDocLabel` and the `doc:<path>` labels.
  - Append `PROJECT_CONTEXT_RULES` only when docs are present.
  - R3: add "project-context documents" to the untrusted sources listed in `INJECTION_GUARD`, wording only; the guard stays unconditional.
- Skills: onion-architecture (Engine), zod, typescript-expert.
- Tests in `prompt.test.ts` › "project context":
  - "each doc wrapped as untrusted with its path label, in input order";
  - "a path with \" < > newline cannot break the label" (AC-43);
  - "a doc containing </untrusted> stays fenced";
  - "INJECTION_GUARD names project-context documents and is in every system message" (AC-42);
  - "PROJECT_CONTEXT_RULES in system with docs; no rules and no section without docs" (AC-48, AC-63).
- Done when:
  - the new tests fail first, then pass;
  - the snapshot diffs change only the guard sentence, the specs labels and the specs input;
  - `npm run typecheck` and `npm test` pass (cwd reviewer-core);
  - `pnpm typecheck`, `tsc -p tsconfig.test.json`, the server unit lane and the layer check pass (cwd server; the unit lane catches any server test that pins the guard text).

### T8. Executor: resolve, log, trace (module: server) [TDD] → AC-39, AC-40, AC-45–49, AC-51, AC-55, AC-57, AC-59, AC-60–62, AC-64
- Files:
  - modify `server/src/modules/reviews/ports.ts:179-194` (`projectContext: ProjectContextReadPort`);
  - modify `run-executor.ts:21,111,165-239,306-338,384-414`;
  - modify `reviews/routes.ts:26-38`;
  - modify `server/test/reviews-service.test.ts:229-250,492-576`;
  - create `server/test/project-context-run.it.test.ts`.
- Change:
  - `runOneAgent` calls `forRun(workspaceId, pull.repoId, agent.id)` before `reviewPullRequest`.
  - Log `Project context: skipped <path> (<reason>)` for each skip (AC-46) and `Project context: N document(s), T tok` once (AC-47).
  - Pass `specs: docs.map({path,text})` only when there are docs (AC-48).
  - Trace: `specs_read` = injected paths (AC-51), plus `prompt_assembly.specs_detail` and `specs_skipped`.
  - Drop `ResolvedIntent.specsRead` (AC-64).
- Skills: onion-architecture, typescript-expert.
- Tests:
  - `reviews-service.test.ts`:
    - "docs reach the prompt in order, trace specs_read/specs_detail/specs_skipped and log lines";
    - "no docs → no Project context section, prompt unchanged";
    - "LLM called once with context" (AC-49);
    - "repo_intel off still injects";
    - rewrite `:492-523` as "intent refs are not in specs_read".
  - `project-context-run.it.test.ts`, with a tmp clone dir set as `clone_path` and `MockLLMProvider`:
    - "POST /pulls/:id/review reads the working copy, skips the missing path, trace persisted";
    - "attached path read from the PR's repo B, not A" (AC-61).
- Done when:
  - the tests fail first, then pass;
  - server typecheck, test typecheck, the unit lane, the layer check and `.it.test` (Docker) pass.
- Human action (AC-59, manual eval):
  1. Attach a doc stating "module `api/` does not import `db/` directly" to an agent.
  2. Review a demo PR in which `api/x.ts` imports `db/`, with a real key.
  3. Record whether a finding names the doc path.

### T9. Client data layer + helpers + i18n (module: client) [TDD helpers] → AC-24, AC-25, AC-27, AC-34, AC-67
- Files:
  - create `client/src/lib/hooks/project-context.ts`;
  - create `client/src/lib/project-context.ts` and its `.test.ts`;
  - rewrite `client/messages/en/context.json`;
  - modify `client/src/i18n/client-messages.ts:9`;
  - modify `client/messages/en/agents.json:48-54` (`editor.tabs.context`) and `client/messages/en/skills.json:59-63` (`detail.tabs.context`);
  - create `client/src/lib/hooks/project-context-save.test.tsx`.
- Change:
  - Hooks:
    - `contextKeys` with sibling keys `listing(repoId)`, `document(repoId,path)` and `attachments(kind,id)`;
    - `contextListingOptions`, `useContextListing`, `useContextDocument`, `useContextAttachments`;
    - `useSaveContextAttachments(kind,id)`, following `agents.ts:132-160` (scope, optimistic `setQueryData`, the last save to settle invalidates attachments and listing), with `meta:{errorToast:false}`.
  - Helpers: `buildContextRows(documents, attached, truncated)`, `filterRows(rows, text)`, `attachedTokens`, `splitPath` (name/dir), `serializeAs(paths)`, `moveItem`.
- Skills: frontend-ui-architecture, react-best-practices, typescript-expert, react-testing-library.
- Tests:
  - helpers:
    - "attached first in saved order then AC-65 order";
    - "unlisted attached marked missing unless truncated";
    - "filter is case-insensitive on path";
    - "token sum skips missing and null";
    - "serializeAs lists paths under ## Project context".
  - hook, with the api mocked: "two quick saves PUT in order, last wins; failed save refetches server paths" (AC-30).
- Done when:
  - the helper tests fail first, then pass;
  - `client-messages.test.ts` passes with `context`;
  - `pnpm typecheck`, `pnpm lint` and `pnpm test` pass (cwd client).

### T10. Shared Context components (module: client) → AC-19–30, AC-38, AC-67–69
- Files:
  - create `client/src/components/context-attachments/{ContextAttachments.tsx,index.ts,styles.ts,ContextAttachments.test.tsx}`;
  - create `client/src/components/context-document-preview/{ContextDocumentPreview.tsx,index.ts,ContextDocumentPreview.test.tsx}`;
  - create `client/src/components/context-type-pill/{ContextTypePill.tsx,index.ts}`.
- Change:
  - `ContextAttachments({ kind, ownerId, header? })`:
    - takes the repo from `useActiveRepo`; with no repo it shows a prompt and runs no query or PUT (AC-38);
    - each row has a checkbox whose `aria-label` includes the path, the file name, its directory, a type pill with visible text, a "missing" mark, and Preview (a modal with `ContextDocumentPreview` and a padded body);
    - drag, or Alt+↑/↓ on the handle, reorders; both are disabled while filtering (AC-26). The pattern is copied from `SkillsTab.tsx:24-38,79-111` (R1 declined);
    - shows the badge (AC-20), the cap notice (AC-69), the footer "≈ N tokens" with the untrusted note (AC-27/28), and an inline `role="alert"` on save error (AC-30).
  - `ContextDocumentPreview({repoId,path})`: a skeleton while loading, "unavailable" on 404 (AC-18), rendered with `Markdown` from `@devdigest/ui`.
- Skills: frontend-ui-architecture, react-best-practices, typescript-expert, react-testing-library.
- Tests:
  - `ContextAttachments.test.tsx`:
    - "check attaches + saves, clear detaches, Alt+ArrowDown reorders, badge and ≈ tokens update";
    - "filter hides rows and disables the handle";
    - "missing row shown in position, clearing it saves without it";
    - "save error shows alert and reverts";
    - "no active repo shows the prompt and never PUTs";
    - "truncated shows the notice".
  - `ContextDocumentPreview.test.tsx`:
    - "renders markdown; <script>, remote img and javascript: link are inert" (NFR);
    - "404 says unavailable".
- Done when:
  - the tests pass;
  - nothing imports from `src/app/` (lint);
  - client typecheck, lint and test pass.

### T11. Project Context page + nav (module: client) → AC-6–18, AC-65, AC-69
- Files:
  - create `client/src/app/repos/[repoId]/context/page.tsx`;
  - create `_components/ProjectContextView/{ProjectContextView.tsx,index.ts,styles.ts,ProjectContextView.test.tsx}` and `_components/ProjectContextView/_components/DocumentList/`;
  - modify `client/src/vendor/ui/nav.ts:21-27`: add `{key:"context",label:"Project Context",icon:"FileText",href:"/repos/:repoId/context"}` to WORKSPACE;
  - modify `client/src/components/app-shell/helpers.ts:43`: add `"context"` to `REPO_SECTIONS`;
  - modify `client/README.md` (route map).
- Change:
  - Header shows the roots and a Refresh button (`refetch`).
  - The list shows path, type pill and tokens. The first document is selected by default.
  - The preview pane shows `ContextDocumentPreview` and "Used by N agents".
  - Footer: "Indexed: N files · T tokens total · last <relative>" (`useNow`, `clampNow`).
  - States: loading skeletons in both panes, error with Retry, empty with the roots, cloning, cap notice.
  - No edit, new, upload, rename or delete controls.
- Skills: next-best-practices, frontend-ui-architecture, react-best-practices, react-testing-library.
- Tests:
  - `ProjectContextView.test.tsx`:
    - "lists sorted docs with tokens, footer totals, selecting shows preview and Used by";
    - "Refresh refetches the listing";
    - "loading placeholders; error → Retry refetches; empty names roots; cloning notice; cap notice";
    - "no edit/new/upload/delete buttons" (AC-12).
  - `app-shell/helpers.test.ts`: "repo switch keeps /context".
- Done when: the tests pass, and client typecheck, lint and test pass.

### T12. Agent editor Context tab (module: client) → AC-19
- Files, all under `client/src/app/agents/[id]/_components/`:
  - modify `AgentEditor/constants.ts:11-14`;
  - modify `AgentDetailView/helpers.ts:2` (`VALID_TABS`);
  - modify `AgentEditor.tsx:24`: the ternary becomes a switch on the tab;
  - create `AgentEditor/_components/ContextTab/{ContextTab.tsx,index.ts,ContextTab.test.tsx}`.
- Change: a thin wrapper that renders `<ContextAttachments kind="agent" ownerId={agent.id}/>`.
- Skills: frontend-ui-architecture, react-best-practices, react-testing-library.
- Tests: `ContextTab.test.tsx` "?tab=context opens the Context tab with the repo's documents".
- Done when: the tests pass, and client typecheck, lint and test pass.

### T13. Skill editor Context tab (module: client) → AC-31–34
- Files, all under `client/src/app/skills/[id]/_components/`:
  - modify `SkillEditor/constants.ts:4-8`, `SkillDetailView/helpers.ts:2`, `SkillEditor.tsx:28-31`;
  - create `SkillEditor/_components/ContextTab/{ContextTab.tsx,index.ts,ContextTab.test.tsx}`.
- Change:
  - Title "Project context to use".
  - Note "Any agent using this skill inherits these documents."
  - "Used by N agents", from `skill.agent_count`.
  - `<ContextAttachments kind="skill">`.
  - A read-only "Serializes as" `<pre>` built by `serializeAs(paths)`.
- Skills: frontend-ui-architecture, react-best-practices, react-testing-library.
- Tests: `ContextTab.test.tsx` "title, inherit note, agent count, attaching updates the Serializes-as box in order".
- Done when: the tests pass, and client typecheck, lint and test pass.

### T14. Run trace drawer (module: client) → AC-51–58
- Files:
  - modify `client/src/app/repos/[repoId]/pulls/[number]/_components/RunTraceDrawer/_components/TraceBody/TraceBody.tsx:42-54,110-112`;
  - modify `client/messages/en/runs.json:35,50` and add the keys `prompt.specsListLabel`, `prompt.specLine`, `config.specsSkipped` and the reason labels;
  - modify `RunTraceDrawer.test.tsx`.
- Change:
  - The section label becomes "Project context — attached specs (untrusted)".
  - A `details` list of `specs_detail` (path · N tok · agent/skill), in prompt order.
  - The header keeps `tok.specs` (AC-56). Expand, copy and full-screen come from the existing `PromptBlock` (AC-53/54).
  - A "Skipped" row in Configuration when `specs_skipped` is not empty (AC-57).
  - Traces without the new fields render as they do today (AC-58).
- Skills: frontend-ui-architecture, react-best-practices, react-testing-library.
- Tests in `RunTraceDrawer.test.tsx`:
  - "specs_read chips in order; Project context section lists docs with tokens and total; expand shows the full text; skipped row with reasons";
  - "old trace without specs_detail renders without the list".
- Done when: the tests pass, and client typecheck, lint and test pass.

### T15. e2e flow 13 (module: e2e) → AC-6, AC-17
- Files: create `e2e/specs/13-project-context.flow.json`, using only `--url`, `--text` and `find`.
- Change:
  - Open the app and click "Project Context" in the sidebar.
  - Assert the cloning notice. The seeded repo has `clonePath: null` (`server/src/db/seed.ts:106`).
  - Open `/agents`, open a seeded agent by its name (`server/src/db/seed.ts:203-256`), click "Context", and assert the tab is shown. No LLM call, no seed change.
- Tests: the flow "sidebar Project Context → cloning notice → agent Context tab".
- Done when: `npm run typecheck` and `npm run e2e:hermetic` pass (cwd e2e).

### T16. Verify → all ACs
- Agent: `plan-verifier` (read-only), after implementer and architecture-reviewer.
- Input: this plan, the spec, branch `feat/project-context`.
- Done when:
  - every task's *Done when* and every P1/P2 AC (AC-1…AC-70) is **Met** with evidence;
  - the matrix below has a task and a test for every P1/P2 AC, and a commit sha or `uncommitted`;
  - AC-59 is reported as **Not verifiable** unless the T8 human action was recorded;
  - P3 ACs without a task are reported as *Not planned* (AC-34 is planned in T13).

## Traceability matrix          (commit column: sha, or `uncommitted` until the main session commits)
| AC | Priority | Tasks | Tests | Commit |
|---|---|---|---|---|
| AC-1 | P1 | T2, T3 | domain "default roots match…"; adapter "lists docs/a.md…" | — |
| AC-2 | P1 | T2 | domain "loadConfig default roots", "splitRoots" | — |
| AC-3 | P1 | T3 | adapter "skips node_modules…", "symlink outside not listed" | — |
| AC-4 | P1 | T2 | domain "docs/specs/a.md is specs" | — |
| AC-70 | P1 | T2, T5 | domain "rfcs/a.md … typed docs"; service "custom-root doc … listed as docs" | — |
| AC-5 | P1 | T5 | service "tokens via countTokens" | — |
| AC-6 | P1 | T11, T15 | helpers.test "repo switch keeps /context"; flow 13 | — |
| AC-7 | P1 | T5, T6, T11 | ProjectContextView "lists sorted docs…"; routes "listing 200" | — |
| AC-8 | P1 | T5, T11 | same | — |
| AC-9 | P1 | T5, T11 | ProjectContextView "footer totals" | — |
| AC-10 | P1 | T10, T11 | ProjectContextView "selecting shows preview" | — |
| AC-11 | P1 | T4, T5, T11 | repo.it "usedByAgents counts…"; ProjectContextView "Used by" | — |
| AC-12 | P1 | T11 | ProjectContextView "no edit/new/upload/delete buttons" | — |
| AC-13 | P2 | T6, T11 | routes "zero GitHub calls"; ProjectContextView "Refresh refetches" | — |
| AC-14 | P1 | T11 | ProjectContextView "loading placeholders" | — |
| AC-15 | P1 | T11 | ProjectContextView "error → Retry" | — |
| AC-16 | P1 | T5, T11 | service "empty listing returns roots"; view "empty names roots" | — |
| AC-17 | P2 | T5, T11, T15 | service "cloning when clonePath null"; view "cloning notice"; flow 13 | — |
| AC-18 | P1 | T6, T10 | routes "document 404"; Preview "404 says unavailable" | — |
| AC-19 | P1 | T10, T12 | ContextAttachments flow; agent ContextTab | — |
| AC-20 | P1 | T10 | ContextAttachments "badge … update" | — |
| AC-21 | P1 | T6, T10 | ContextAttachments "check attaches + saves"; routes "PUT agent paths" | — |
| AC-22 | P1 | T6, T10 | ContextAttachments "clear detaches" | — |
| AC-23 | P1 | T6, T10 | ContextAttachments "Alt+ArrowDown reorders" | — |
| AC-24 | P1 | T9, T10 | helpers "attached first…" | — |
| AC-25 | P2 | T9, T10 | helpers "filter case-insensitive"; ContextAttachments "filter hides rows" | — |
| AC-26 | P2 | T10 | ContextAttachments "…disables the handle" | — |
| AC-27 | P1 | T9, T10 | helpers "token sum…"; ContextAttachments "≈ tokens update" | — |
| AC-28 | P1 | T10 | ContextAttachments flow (footer note) | — |
| AC-29 | P1 | T10 | ContextAttachments Preview modal; Preview "renders markdown" | — |
| AC-30 | P1 | T9, T10 | hook "failed save refetches"; ContextAttachments "save error…" | — |
| AC-31 | P1 | T13 | skill ContextTab | — |
| AC-32 | P1 | T13 | skill ContextTab "inherit note" | — |
| AC-33 | P2 | T13 | skill ContextTab "agent count" | — |
| AC-34 | P3 | T9, T13 | helpers "serializeAs"; skill ContextTab "Serializes-as box" | — |
| AC-35 | P1 | T1, T4, T6 | repo.it "set then get keeps order"; routes "GET returns order" | — |
| AC-36 | P1 | T4, T6 | repo.it "versions unchanged"; routes "agent version unchanged" | — |
| AC-37 | P1 | T2, T5, T6 | domain "rejects /abs.md…"; routes "PUT … 422 and previous kept" | — |
| AC-38 | P1 | T10 | ContextAttachments "no active repo … never PUTs" | — |
| AC-39 | P1 | T5, T8 | run.it "reads the working copy…" | — |
| AC-40 | P1 | T5, T8 | service "forRun order…"; reviews-service "docs in order" | — |
| AC-41 | P1 | T7 | prompt "each doc wrapped as untrusted with its path label" | — |
| AC-42 | P1 | T7 | prompt "INJECTION_GUARD names project-context documents and is in every system message" | — |
| AC-43 | P1 | T7 | prompt "path with \" < > newline cannot break the label" | — |
| AC-44 | P1 | T3, T5, T8 | adapter "read reasons…"; service "missing / over_limit recorded" | — |
| AC-45 | P1 | T8 | reviews-service "…specs_skipped…" | — |
| AC-46 | P2 | T8 | reviews-service "…log lines" | — |
| AC-47 | P2 | T8 | reviews-service "…log lines" | — |
| AC-48 | P1 | T7, T8 | prompt "no section without docs"; reviews-service "no docs → no section" | — |
| AC-49 | P1 | T5, T8 | reviews-service "LLM called once with context" | — |
| AC-50 | P1 | T3, T5 | adapter "over_limit (2.1 MB)" | — |
| AC-51 | P1 | T8, T14 | reviews-service "trace specs_read"; drawer "specs_read chips in order" | — |
| AC-52 | P1 | T14 | drawer "Project context section…" | — |
| AC-53 | P1 | T14 | drawer "expand shows the full text" | — |
| AC-54 | P1 | T14 | drawer (copy and full-screen via PromptBlock) | — |
| AC-55 | P1 | T8, T14 | reviews-service "specs_detail"; drawer "lists docs with tokens" | — |
| AC-56 | P2 | T14 | drawer "…and total" | — |
| AC-57 | P1 | T8, T14 | drawer "skipped row with reasons" | — |
| AC-58 | P1 | T1, T14 | contracts "RunTrace without … parses"; drawer "old trace…" | — |
| AC-59 | P2 | T7, T8 | manual eval (T8 human action) | — |
| AC-60 | P1 | T2, T5 | domain "dedupeFirst"; service "duplicate kept once" | — |
| AC-61 | P1 | T5, T8 | service "A vs B"; run.it "repo B, not A" | — |
| AC-62 | P1 | T5, T8 | service "forRun includes all readable" | — |
| AC-63 | P1 | T7 | prompt "PROJECT_CONTEXT_RULES in system with docs…" | — |
| AC-64 | P1 | T8 | reviews-service "intent refs are not in specs_read" | — |
| AC-65 | P2 | T2, T11 | domain "sort specs→docs→insights" | — |
| AC-66 | P1 | T2, T5 | domain "cap 1,000 of 1,001"; service "truncated at 1,000" | — |
| AC-67 | P1 | T9, T10 | helpers "unlisted attached marked missing"; ContextAttachments "missing row" | — |
| AC-68 | P1 | T10 | ContextAttachments "clearing it saves without it" | — |
| AC-69 | P1 | T10, T11 | ContextAttachments "truncated shows the notice"; view "cap notice" | — |

## Verification
1. cwd `server`:
   - `pnpm typecheck`
   - `pnpm exec tsc --noEmit -p tsconfig.test.json`
   - `pnpm exec vitest run --exclude '**/*.it.test.ts'`
   - `pnpm exec depcruise src ../reviewer-core/src --config ../.claude/skills/onion-architecture/assets/depcruise.cjs --ignore-known ../.claude/skills/onion-architecture/assets/known-violations.json`
   - `TESTCONTAINERS_RYUK_DISABLED=true pnpm exec vitest run .it.test`
2. cwd `reviewer-core`: `npm run typecheck` · `npm test`
3. cwd `client`: `pnpm typecheck` · `pnpm lint` · `pnpm test`
4. repo root: `diff -r server/src/vendor/shared client/src/vendor/shared` (must be empty)
5. cwd `e2e`: `npm run typecheck` · `npm run e2e:hermetic`

## Out of scope / for reviewers
- Out of scope:
  - auto-selection, editing or uploading documents, Coverage, chunking or embeddings, versions on attach, non-`.md` formats, mcp exposure, failed-run trace changes;
  - `trace-builder.ts` (unused, left as is);
  - seed changes;
  - a shared reorder hook (R1), a token cache (R2), server-side "missing" (R5).
- Architecture review hotspots (architecture-reviewer):
  - the new port `ContextFilesPort`, with its fs adapter, mock and container override;
  - `contained-read.ts` gains a second export (Infrastructure ring);
  - cross-module imports `project-context → agents|skills|repos/ports` and `reviews/ports → project-context/ports`;
  - `/agents/:id/context` and `/skills/:id/context` are served by the project-context plugin;
  - new container getters `projectContextRepo`, `projectContextService`, `contextFiles`;
  - the reviewer-core public API changes: `specs` is retyped and the `INJECTION_GUARD` text changes; check other consumers of `ReviewInput`;
  - client promotions to `src/components/context-*` and the edit to `vendor/ui/nav.ts`;
  - reorder logic is duplicated from SkillsTab (R1 declined).
- Security review hotspots:
  - save-path validation (`..`, absolute, `\`, NUL, roots) and the `.strict()` body;
  - `?path=` on the document route;
  - realpath containment, the symlink policy, and the TOCTOU window between stat and read;
  - label neutralisation and untrusted doc text in the prompt (`PROJECT_CONTEXT_RULES` and the new `INJECTION_GUARD` wording);
  - untrusted paths in run logs and the trace;
  - the Markdown preview (script tags, remote images, `javascript:` links);
  - workspace scoping on all six routes;
  - the unbounded walk of a huge repository (no cap on visited entries).

## Risks & open questions
- When a listing is capped, the client cannot tell an attached path beyond the first 1,000 from a missing one. Such rows show as attached without the "missing" mark (R5 declined; accepted by the user).
- Very large repositories: each listing walks every non-excluded entry and re-tokenizes up to 1,000 files (R2 declined; P6 declined).
- `tokens: null` for a listed document that is unreadable or over 2 MB is a UI detail the spec does not cover. It shows "—" and is left out of totals; the reviewer should confirm.
- Reusing `EXCLUDED_DIRS` includes `vendor`, so `vendor/**/docs/*.md` is never discovered. This follows AC-3.
- A resync during a run can expose a half-written document. Each document is read once per run (edge case accepted by the spec).
- The `INJECTION_GUARD` wording change (R3) changes the system prompt of every run. A server test that pins the full guard text would fail; the T7 *Done when* runs the server unit lane to catch it.
- `docs/intent-layer.md:69` still says `specs_read` holds intent refs, which is stale after T8 → doc-writer.

## Wrap-up
- Docs (doc-writer):
  - a "Project Context" how-it-works page covering discovery, attachments, the run path and the trace fields;
  - update `docs/intent-layer.md:69` (`specs_read`);
  - an ADR: "Project context: paths in junction tables, unversioned, read from the default-branch working copy".
- `/engineering-insights wrap-up` (main session) · spec Status → implemented (set by the user).