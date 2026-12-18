# INSIGHTS — agent-runner/

Non-obvious lessons for this module, read before non-trivial work here.
**Append-only:** add entries at the end of a section; never rewrite or delete (corrections → `Supersedes "<title>" (<date>): …`).
Entry format: `- **YYYY-MM-DD — <title>.** <Do/avoid X> when <context>, because <why>. (\`path\`)`
Record with `/engineering-insights` (capture · wrap-up · review). Rules belong in `AGENTS.md`, design in `docs/`.

> Entries dated 2026-07-08 came with the course's version of this package. AC and T numbers in them
> refer to its spec, and `server/src/modules/ci/` does not exist in this repo yet.

## What Works

2026-07-08 — `ncc build src/index.ts -o dist` fully inlines both `@devdigest/reviewer-core` (raw TS via tsconfig path alias) and `@devdigest/shared` (also a path alias) plus their transitive deps (`zod`, `openai`) into a single `dist/index.js` with zero top-level `import`/`require` statements — verified with `grep -c "^import\|require(" dist/index.js` returning 0. `node dist/index.js` runs standalone. ref: agent-runner/package.json:9

- **2026-12-16 — Test the bundle, not only the source.** Build with ncc, copy `index.js` alone and spawn it, because all 23 source tests passed while the shipped file did nothing and exited 0. To stub the network in that process, patch `https.request` as well as `fetch`: the OpenAI SDK uses node-fetch. (`agent-runner/src/bundle.test.ts`)

## What Doesn't Work

2026-07-08 — `pnpm typecheck` in `agent-runner` fails with `Cannot find module 'zod'` / `'openai'` errors pointing at `reviewer-core/src/llm/*.ts` if `reviewer-core/node_modules` was never installed. Because this repo is NOT a monorepo (no `pnpm-workspace.yaml`, no hoisting across packages), TypeScript's `moduleResolution: "Bundler"` walks up the ancestor directories of the *importing file* — `reviewer-core/src/llm/` → `reviewer-core/` → repo root — and never reaches `agent-runner/node_modules` (a sibling, not an ancestor). Fix: `cd reviewer-core && pnpm install` once (creates gitignored `node_modules`, touches no tracked files) — this is also required for `cd server && pnpm typecheck` to pass cleanly, so it is not agent-runner-specific. ref: agent-runner/tsconfig.json:20

- **2026-12-16 — `import.meta.url === file://${argv[1]}` as a main-module check.** Avoid it in a CLI whose exit code is a gate: macOS temp dirs are symlinks and URLs encode spaces, so it is false there and the process exits 0 without running. Keep an entry file that always runs. (`agent-runner/src/index.ts`)

## Codebase Patterns

2026-07-08 — `agent-runner/tsconfig.json` intentionally mirrors `server/tsconfig.json`'s compiler options and path-alias block verbatim (aliasing `@devdigest/reviewer-core` → `../reviewer-core/src/index.ts` and `@devdigest/shared` → `../server/src/vendor/shared/index.ts`), so both consumers resolve the exact same source files. `agent-runner/vitest.config.ts` re-declares the same two aliases (vitest/vite doesn't read `tsconfig.json` paths automatically) — matches the pattern already used in `reviewer-core/vitest.config.ts`. ref: agent-runner/tsconfig.json:21

- **2026-12-16 — Diff headers are only headers outside a hunk.** Use the line counts in `@@` to find where a hunk ends, because an added source line `++ b/x` looks like a `+++ b/x` header, and reading it as one makes grounding drop real findings. The server's parser still has this. (`agent-runner/src/diff.ts`, `server/src/modules/reviews/diff.ts`)
- **2026-12-16 — Changing a parsed path means changing `diff.raw` too.** In map-reduce, `sliceDiff` looks for the path in the raw `diff --git` line; if they differ, the model silently gets an empty diff for that file. (`reviewer-core/src/review/reduce.ts`)
- **2026-12-16 — Grounding keeps one entry per path.** Merge diff sections that end up with the same path, because `buildLineIndex` overwrites the earlier one and drops its findings. It happens with odd file names after decoding. (`reviewer-core/src/grounding.ts`, `agent-runner/src/diff.ts`)
- **2026-12-16 — The engine does not fence `task`.** Wrap any PR text that goes into it with `wrapUntrusted`, because `assemblePrompt` puts `task` in the prompt as trusted text. (`agent-runner/src/run.ts`)
- **2026-12-18 — Supersedes "How should findings on deleted files be gated?" (2026-12-16).** Grade a file with no lines after the PR (deleted or emptied) on its old line numbers, and drop its inline comments, because grounding only knows new-side lines and dropped every finding there. A dropped finding still doesn't fail the run: most are made up. Only when no section gives the path new lines, since a type change is a delete plus an add of one path. (`agent-runner/src/diff.ts`)
- **2026-12-18 — Keep new `pull_request.head.*` fields in the event schema optional and nullable.** The `run.test.ts` fixtures carry `head: { repo: { fork } }` with no `sha`, so a required field breaks every runner test. Artifact identity fields that are missing are simply omitted. (`agent-runner/src/context.ts`)

## Tool & Library Notes

2026-07-08 — `@vercel/ncc` versions jump from `0.38.4` straight to `0.43.0`/`0.44.x` on npm (no `0.39`–`0.42` releases). A `^0.38.3` semver range resolves to `0.38.4`, not the newer `0.44.x` line — pin explicitly if the newer major-minor is desired. ref: agent-runner/package.json:15

- **2026-12-16 — ncc type-checks every file in the tsconfig `include`, tests too.** A type error in a `*.test.ts` breaks `pnpm build` and skips `bundle.test.ts`. (`@vercel/ncc` 0.38.4)
- **2026-12-16 — `yaml` prints warnings with the document's text to stderr.** Pass `logLevel: 'error'` when the log is read by GitHub Actions, or a manifest line can become a workflow command. (`agent-runner/src/manifest.ts`)

## Recurring Errors & Fixes

2026-07-08 — A hand-rolled unified-diff parser (`diff.ts`) that does `raw.split('\n')` without dropping a trailing empty element will over-count the last hunk's new-side line coverage by one. Any diff string terminated by `\n` (which `git diff` / GitHub's `Accept: application/vnd.github.v3.diff` output always is) produces a trailing `''` after `split('\n')`; if the parser's "else = context line" branch doesn't special-case it, that phantom line gets pushed onto `newLineNumbers`, silently widening what the citation-grounding gate considers "in the diff" by one line past the real hunk. Fix: `if (lines[lines.length - 1] === '') lines.pop()` right after the split, before the per-line loop. Caught by a fixture test asserting the exact `newLineNumbers` array, not just hunk counts. ref: agent-runner/src/diff.ts:19

2026-07-08 — `if (result.error) {...} else { result.artifact.findings_count }` does NOT narrow a discriminated union (`RunCiSuccess | RunCiFailure`) in TypeScript when the discriminant property (`error`) is typed `string` on the failure branch and `undefined` on the success branch (not a shared literal). `tsc` correctly refuses to narrow on truthiness here (a failure could theoretically carry `error: ''`). Discriminate on a property with a real type difference instead — `result.artifact === null` (`CiResultArtifact | null`) narrows cleanly both ways. ref: agent-runner/src/index.ts:52

- **2026-12-16 — `Headers.append: "Bearer …" is an invalid header value`.** `fetch` prints the whole header, token included, when the secret contains a line break. Redact error messages before logging. (`agent-runner/src/redact.ts`)

## Session Notes

2026-07-08 — T7: scaffolded `agent-runner/` (`package.json`, `tsconfig.json`, `src/index.ts` placeholder importing `groundingSummary` from reviewer-core + `AgentManifest` from shared, `vitest.config.ts`). Hit the cross-package `node_modules` resolution gotcha (see What Doesn't Work) — resolved by installing `reviewer-core`'s own deps. `pnpm typecheck`, `pnpm build` (ncc, single bundle, zero external imports), and `pnpm test` (no test files, passWithNoTests) all pass. Files: agent-runner/package.json, agent-runner/tsconfig.json, agent-runner/src/index.ts, agent-runner/vitest.config.ts.

2026-07-08 — T8: implemented the real CI runner CLI, replacing T7's placeholder. Module layout: `manifest.ts` (locate + Zod-validate the single `.devdigest/agents/*.yaml`), `skills.ts` (read `.devdigest/skills/<slug>.md` bodies), `context.ts` (resolve owner/repo/PR number/title/body from `GITHUB_REPOSITORY`/`PR_NUMBER`/`GITHUB_EVENT_PATH`), `diff.ts` (self-authored unified-diff parser — can't import the server's, would break bundle self-containment), `github.ts` (hand-rolled `fetch`-based GitHub REST calls — `octokit` isn't a declared dependency and adding one wasn't in scope), `artifact.ts` (build + `CiResultArtifact.safeParse` the result JSON), `errors.ts` (`RunnerError`), `run.ts` (`runCi` — the single orchestrator, one top-level try/catch for Q5 hard-fail semantics), `index.ts` (CLI entry, wires real fs/fetch/`OpenRouterProvider` into `runCi`). `run.ts` calls reviewer-core's real `reviewPullRequest` (which internally does `assemblePrompt`/`wrapUntrusted`/`groundFindings`) — never hand-rolls any of that — then computes the GitHub event and exit code deterministically via `toReviewPayload`/`countBlockers`/`gateTriggered` against the manifest's `ci_fail_on`, ignoring the model's self-reported `verdict`. Gap found: `AgentManifest` (frozen shared contract) has no `post_as` field — only `CiExportInput` (server export-time input) does, and the already-generated GHA workflow doesn't pass a `POST_AS`-shaped env var either. Resolved by making `postAs` an explicit `runCi()` parameter (fully unit-testable) and resolving it at the CLI layer from an optional `DEVDIGEST_POST_AS` env var (default `'github_review'`) — flagged as a cross-track wiring gap for whoever finishes the end-to-end workflow → runner env contract. 19 hermetic tests (`manifest.test.ts`, `diff.test.ts`, `run.test.ts`) cover AC-20 through AC-26, AC-36 parity, and the Q5 hard-fail path; `pnpm typecheck`, `pnpm test`, and `pnpm build` all pass; `dist/index.js`'s 7 `@devdigest` occurrences are all inside comments, confirming zero runtime `@devdigest/*` imports survive bundling. Files: agent-runner/src/{errors,manifest,skills,diff,context,github,artifact,run,index}.ts, agent-runner/src/{manifest,diff,run}.test.ts.

### 2026-12-16 — Import from the course repo and hardening
Imported from `lesson-7-lab/agent-runner` at 8bedb5c. It fits our diverged `reviewer-core` with no compatibility changes; every fix was for a problem in the original. Rules moved to `AGENTS.md`.

## Open Questions

2026-07-08 — `AgentManifest` has no `post_as` field and the generated GHA workflow (`server/src/modules/ci/workflow.ts`) doesn't set a `POST_AS`-equivalent env var, so in production the runner will always fall back to `index.ts`'s default (`'github_review'`) regardless of what the studio's export dialog captured (`CiExportInput.post_as`). Should `post_as` be folded into `AgentManifest` (persisted per-agent, read by the runner) or threaded through the workflow as an explicit env var? Whoever owns the export/workflow-generation track should close this loop — `runCi()` already accepts `postAs` as a first-class parameter, so wiring either fix through only touches `index.ts` plus the manifest/workflow generator. ref: server/src/vendor/shared/contracts/eval-ci.ts (AgentManifest), agent-runner/src/index.ts:25

- **2026-12-16 — How should findings on deleted files be gated?** They have no new-side line, so grounding drops them and deleting `auth.ts` can't fail CI. The review now names deleted files. A real fix belongs in `reviewer-core`, for the studio too.
