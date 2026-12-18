# INSIGHTS — project-wide (cross-module)

Non-obvious lessons for this module, read before non-trivial work here.
**Append-only:** add entries at the end of a section; never rewrite or delete (corrections → `Supersedes "<title>" (<date>): …`).
Entry format: `- **YYYY-MM-DD — <title>.** <Do/avoid X> when <context>, because <why>. (\`path\`)`
Record with `/engineering-insights` (capture · wrap-up · review). Rules belong in `AGENTS.md`, design in `docs/`.

## What Works
<!-- Approaches and solutions that proved themselves. -->
- **2026-11-26 — Skill evals: test the rules the code can't show.** When evaluating a repo-specific skill in `.claude/skills/`, assert on rules not visible in existing code (don't extend an `export *` barrel, stay inside the module, `queryOptions`), because baseline agents copy visible conventions (`_components/` nesting, promotion to `src/lib/`) and those assertions passed 13/15 with and without the skill. (`.claude/skills/frontend-ui-architecture/evals/`)
- **2026-12-01 — pr-self-review: write each filled reviewer brief to `RUN/briefs/<batch>.md` and point the subagent at the file.** Keeps 17 parallel launches short and identical to the brief; in a `git worktree` the run dir is `.git/worktrees/<name>/pr-self-review/run`. Fix introduced findings once, then accept the remaining minors — every re-run surfaces fresh nits.
- **2026-12-10 — Cross-model review of a plan before code pays for itself.** Sending spec + plan (about 29k tokens) to a model of another family with a fixed checklist cost $0.35 and found 7 majors the planner accepted, e.g. a rate limit that ran before an in-flight join. Ask the planner for an appended "Amendments" section, not a re-emitted plan. (`specs/2026-12-10-pr-brief.plan.md`)

## What Doesn't Work
<!-- Dead ends and antipatterns — always with WHY. Most-skipped, most valuable. -->
- **2026-11-26 — Client-only tasks drift into `server/` and contracts.** Avoid letting an agent fill a missing API field by editing `server/` + both `vendor/shared` copies during a client task, because a no-skill eval run did exactly that for a UI chip; the skill now says to make the prop optional and report the field. (`.claude/skills/frontend-ui-architecture/SKILL.md`)
- **2026-11-26 — Symlinking `node_modules` into a git worktree is not ignored.** Remove a `server/node_modules` / `reviewer-core/node_modules` symlink before `git add` in a `.claude/worktrees/*` checkout, because `.gitignore`'s `node_modules/` (trailing slash) matches directories only, so the symlink shows as untracked and `git add -A` would commit it. (`.gitignore`)
- **2026-11-27 — `server/tsconfig.test.json` is not on `main` yet.** Fall back to `tsc --noEmit -p tsconfig.json` in any script that type-checks `server/` from a branch cut off `main`, because `-p tsconfig.test.json` fails there with `TS5058: The specified path does not exist`. (`.claude/skills/pr-self-review/skill-map.json`)
- **2026-11-27 — A blocked `gh pr create` cancels the whole Bash call.** Don't chain `git checkout …` (or anything else) with `gh pr create` in one command, because the pr-self-review `PreToolUse` hook rejects the entire call, so the checkout silently never happens and later commands run on the wrong branch. For stacked PRs run the review with `--base <parent branch>`: the gate reads `baseRef` from the verdict. (`.claude/skills/pr-self-review/scripts/gate.mjs`)
- **2026-11-29 — Agent `isolation: "worktree"` checkouts have no `node_modules`.** Run the read-only subagents (plan-verifier, architecture-reviewer) and test-writer in the main checkout, and use a worktree only for agents that need no deps (doc-writer), because `node_modules` is gitignored, so depcruise/vitest can't run there and `guard.mjs` blocks `pnpm install`/`npm ci`. (`.claude/agents/hooks/guard.mjs`)
- **2026-11-29 — Agent `isolation: "worktree"` is cut from `main`, not the current branch.** Don't expect branch-only files (new agents, hooks, specs) inside `.claude/worktrees/agent-<id>/`, because the worktree was created at 602ae7d (main) while HEAD was `feat/subagents`; the frontmatter hook still runs the main checkout's `guard.mjs` via `$CLAUDE_PROJECT_DIR`, so `rootFor()` treats `.claude/worktrees/<id>/` as the root (before that fix every doc-writer write there was blocked). (`.claude/agents/hooks/guard.mjs`)
- **2026-12-09 — Don't denylist git flags by prefix.** Blocking args that start with `-O` let `git grep -nOsh` and `--op=sh` (git accepts flag clusters and abbreviated long options) run a program; `guard.mjs` now allowlists grep flags, long ones spelled out exactly. (`.claude/agents/hooks/guard.mjs` `checkGrepArgs`)
- **2026-12-10 — Running mutation checks while checking the app in a browser.** `tsx watch` restarts the dev API on every mutated `server/src` file, so pages fail to load at random. Do the browser check after the mutation run, or against an API started without watch.
- **2026-12-10 — A test-first "404 for a foreign workspace" test passes while the route does not exist.** Add a control request that proves the route is mounted. (`server/test/brief.it.test.ts`)
- **2026-12-18 — Running `scripts/e2e.sh` while a dev web server of the same checkout is up.** Both run `next dev` in `client/` and share `client/.next`, so the dev server afterwards serves a bundle with the e2e `NEXT_PUBLIC_API_BASE` (dead port): pages show "No repo selected" / load errors with no API request in the network log. Stop the dev web first, and `rm -rf client/.next` before restarting it. (`scripts/e2e.sh`)
- **2026-12-18 — Letting `test-writer` launch the hermetic e2e.** Its Bash guard rejects env-assignment prefixes (`E2E_PG_PORT=… ./scripts/e2e.sh`), so with non-default ports the main session must run the script. (`.claude/agents/hooks/guard.mjs`)
- **2026-12-18 — The pr-self-review gate also fires on `gh pr create/merge` for other repos.** `gate.mjs` checks the verdict of the branch in the session cwd, whatever repo `--repo` names. So run `/pr-self-review` before scripting PRs in a demo or target repo, and don't edit code between that review and those commands. (`.claude/skills/pr-self-review/scripts/gate.mjs`)

## Codebase Patterns
<!-- Non-default conventions and architecture decisions. -->
- **2026-11-21 — The two `vendor/shared` contract copies have drifted.** Before changing or relying on a Zod contract, `diff -r server/src/vendor/shared client/src/vendor/shared` and update both deliberately, because each package resolves `@devdigest/shared` to its own unlinked copy. (`server/src/vendor/shared`, `client/src/vendor/shared`)
- **2026-12-03 — A new top-level module needs three tooling edits before an agent can work in it.** Add it to `MODULES` in `.claude/agents/hooks/guard.mjs`, to `PATH_PROFILES["test-paths"].include` in the same file, and route its globs in `.claude/skills/pr-self-review/skill-map.json`; otherwise subagents cannot run its commands, `test-writer` cannot write a test there, and self-review silently skips the new code. (`.claude/agents/hooks/guard.mjs`)
- **2026-12-18 — Keep the exported manifest path stable per CI installation.** The runner fails when `.devdigest/agents/` holds more than one YAML, and `commitFiles` can only add or update files, never delete. So `ci_installations.agent_slug` is fixed at first install, and exporting a second agent to the same repo is refused. (`server/src/modules/ci/service.ts`, `agent-runner/src/manifest.ts`)

## Tool & Library Notes
<!-- Dependency quirks, with library + version. -->
- **2026-11-26 — skill-creator scripts need Python ≥ 3.10.** `generate_review.py` fails with `TypeError: unsupported operand type(s) for |: 'type' and 'NoneType'` under `/usr/bin/python3` (3.9.6); run it with `/opt/homebrew/bin/python3` (3.14). Version a skill under `metadata.version`, because `quick_validate.py` rejects unknown top-level frontmatter keys. (skill-creator `eval-viewer/generate_review.py`)
- **2026-11-26 — dependency-cruiser 17 under pnpm needs `preserveSymlinks: true` for a stable baseline.** Keep it set in the onion layer-check config, because otherwise packages resolve to `node_modules/.pnpm/<pkg>@<ver>/…` and every version bump invalidates `known-violations.json`. (`.claude/skills/onion-architecture/assets/depcruise.cjs`)
- **2026-11-26 — dependency-cruiser path rules only see resolved package paths.** Keep the `resolvable` (`couldNotResolve`) rule and run the layer check only with deps installed, because without `node_modules` an import stays a bare `drizzle-orm` and every `node_modules/<pkg>/` rule silently passes. (`.claude/skills/onion-architecture/assets/depcruise.cjs`)
- **2026-11-27 — dependency-cruiser 17 `err` output is line-less.** Parse `^\s*(error|warn) <rule>: <from> → <to>` and resolve paths against the run directory (`server/`, so reviewer-core shows as `../reviewer-core/src/…`); the exit code equals the error count (53 without the baseline), not 1, and there are no line numbers. (`.claude/skills/pr-self-review/scripts/checks.mjs`)
- **2026-11-29 — Node 25 `node --test <dir>` fails.** Pass a glob (`node --test .claude/agents/hooks/*.test.mjs`), because the directory form errors with `Cannot find module '<dir>'` instead of discovering tests. (Node v25.1.0)
- **2026-11-29 — PyYAML is only in `/usr/bin/python3` (3.9.6).** Use it for one-off frontmatter checks (`yaml.safe_load`), because `/opt/homebrew/bin/python3` (3.14) has no `yaml` module; the 3.14 note above is about skill-creator only. (`.claude/agents/*.md`)

- **2026-12-09 — Nested subagents: `Agent` yes, `Agent(type)` no.** A subagent with `Agent` in `tools:` can spawn subagents (default depth limit 3, `CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH`), but the `Agent(researcher)` type list is ignored outside `claude --agent` — restrict the type in the prompt. (`.claude/agents/spec-creator.md`, `implementation-planner.md`)
- **2026-12-09 — Edited agent files don't reach a running session.** A subagent spawned after its `.md` changed still runs the definition loaded at session start (old tools, no new `skills:`); smoke-test agent frontmatter only after a restart.
- **2026-12-09 — No Grep/Glob tools in this Claude Code build.** Agents (main session too) search through Bash, so a `tools:` list naming Grep/Glob gives nothing and Bash-less agents can't search at all; `guard.mjs readonly-bash` now allows `grep` and `git grep` (not `-O`), Bash-less agents delegate search to `researcher`. (`.claude/agents/hooks/guard.mjs`)
- **2026-12-09 — Single MCP tool names work in an agent's `tools:`.** Supersedes the open question "Do single MCP tool names work in an agent's `tools:`?" (2026-12-09): after a restart spec-creator got exactly `mcp__devdigest__get_findings|get_blast_radius|get_conventions|list_agents`, not `run_agent_on_pr`; nested `researcher` spawn and all six `skills:` worked too.
- **2026-12-09 — The test-writer Bash guard rejects pipes, `;` and a backslash inside double quotes.** In that agent use single-quoted patterns or the Read/Grep tools instead of shell chains. (`.claude/agents/test-writer.md`)

## Recurring Errors & Fixes
<!-- Exact error message → fix. -->
- **2026-12-01 — Server typecheck in a fresh git worktree fails in `adapters/llm/openai.ts`: "Type 'unknown' is not assignable to type 'T'".** The server type-checks against `reviewer-core` source; run `npm ci` in the worktree's `reviewer-core/` too, not only `pnpm install` in `server/`.

## Session Notes
<!-- ### YYYY-MM-DD — <task>, then 2–4 lines. -->

### 2026-11-26 — AGENTS.md as the source of truth
Moved the root and per-module `CLAUDE.md` content into `AGENTS.md`, so every agent tool reads the same rules. Each `CLAUDE.md` is now a `@AGENTS.md` import shim. The root shim keeps the slash-command syntax, which only Claude Code has.
The INSIGHTS/docs headers and the engineering-insights skill now point at `AGENTS.md`. The old mention in the `client/INSIGHTS.md` session note is left as is (append-only).
Still to do: check in a live Claude Code session (`/memory`) that the nested module imports load.

### 2026-11-26 — frontend-ui-architecture skill
Researched 40 sources and wrote `.claude/skills/frontend-ui-architecture/` (SKILL.md v1.0.1, README with all sources, research notes, 3 eval cases). `react-best-practices` lost its container/presentational rule and numeric limits. Evals: iteration 1 was 93% with the skill and 93% without; iteration 2 was 100% vs 83% after the i18n-units and scope fixes. Description-trigger optimization was not run.

### 2026-11-26 — onion-architecture skill
Added `.claude/skills/onion-architecture/` with rings, per-tool references and a dependency-cruiser layer check. Existing debt (58 violations) is baselined in `assets/known-violations.json`, so the check fails only on new ones. In a skill-creator eval, rule adherence was 100% with the skill and 57% without; the biggest gain was new endpoints, which otherwise copy the Drizzle-in-route debt.
Not done: layer check in CI, and refactoring the baselined debt.
### 2026-11-26 — Whole-project architecture audit + phase 0/1
Audit against onion-architecture, frontend-ui-architecture, React/Next skills produced a phased plan (bugs → guardrails → backend ports/UoW → frontend data layer/Next). Done: phase 0 bugs, `vendor/shared` copies made identical with CI `shared-contracts.yml`, CI layer check + test type-check. Deferred: ESLint (needs a debt policy; `server/package.json` must not be committed), dead-code removal (milestones may re-add features).

### 2026-11-27 — pr-self-review skill
Added `.claude/skills/pr-self-review/` and a project `.claude/settings.json` `PreToolUse` hook that blocks `gh pr create` / `gh pr merge` until a verdict passes for the current diff fingerprint. Tested end-to-end in a throwaway worktree: the layer check, typecheck and real reviewer and verifier subagents caught seeded violations; pass, stale-fingerprint and docs-only paths behave correctly.
Not done: a GitHub-side gate (status check or CI). The user chose a local-only gate.
### 2026-11-28 — M2 conventions extractor + API Contract Reviewer
Stacked PRs spec → server → UI → seed/e2e → agent docs. API Contract Reviewer (4 skills, one imported) on demo PR #26 (`demo/skills-api-contract`), n=3 per arm: skills added the path-param rename 3/3 (0/3 without), +27% cost. Results in `docs/m2-experiment.md`.
### 2026-11-29 — test-writer, architecture-reviewer, plan-verifier, doc-writer
Added four subagents on `feat/subagents` (PR #42) from a planner plan plus 3 parallel external researches; sources in `.claude/agents/README.md`. Write limits are enforced by subagent-scoped `hooks: PreToolUse` → `.claude/agents/hooks/guard.mjs` (profiles readonly-bash, test-bash, test-paths, doc-paths), with `mutate.mjs` for one-mutation checks; 15 node tests.
Not done: live smoke runs of the four agents (they need a session restart to appear in the Agent tool).
### 2026-12-03 — M4 devdigest-mcp, delivered as one PR
Fifth top-level package `mcp/` plus two server lookup routes, `.mcp.json`, `mcp.yml`, and the guard/skill-map wiring. The MCP adapter is an HTTP client of the API, so no onion ring moved and the layer-check baseline stayed `[]`.
Left out on purpose: `get_blast_radius` (the exercise) and any e2e coverage (the runner only drives `agent-browser`).

### 2026-12-09 — spec-creator agent, planner → implementation-planner
Added `.claude/agents/spec-creator.md` (EARS specs, design review, blocking questions first, write scope by prompt only) and renamed `planner` to `implementation-planner` (requirements review, recommendations, single- vs multi-agent execution, never touches specs). New spec template, naming `<YYYY-MM-DD>-<slug>.md`, global `SPEC-NN` and statuses draft/approved/implemented/superseded in `specs/README.md`. Not yet tried end-to-end: needs a session restart and a trial run.
### 2026-12-09 — SPEC-01 Project Context via /sdd
Full /sdd run on one branch (Q1 b): 3 slices, every architecture review clean on round 1, 2 verify rounds (round 1 test-only gaps). Open: AC-59 manual eval, e2e flow 13 run (agent-browser), `pnpm db:migrate` for 0016.
### 2026-12-10 — SPEC-02 PR Brief via the SDD agents, on the SPEC-01 branch
PR Brief was built on `feat/project-context` (PR #60) in three slices with test-first tasks; the user delegated spec and plan decisions (D1–D24 in the spec). plan-verifier's one spec gap (AC-39 cut order) was settled by rewording the spec to the tested behaviour. The default `risk_brief` model needs an OpenAI key; with only OpenRouter configured, set Settings → Models → Risk Brief.
### 2026-12-18 — L07 lab session A: Multi-Agent Review via /sdd, autonomous
SDD run without a human at the gates (orchestrator answered from LAB.md), in worktree `.claude/worktrees/multi-agent-review` with its own DB/ports (devdigest_mar, 3011/3010, e2e 5441/3111/3110) beside a parallel session. 3 slices, arch review clean each time, plan-verifier 1 gap round. Ownership boundary vs Export to CI held; shared touch points: `container.ts`, `seed.ts`, `nav.ts`, migrations.
### 2026-12-18 — Export to CI (SPEC-04, L07 lab session B)
Built the agent CI tab, the 4-step Export to CI wizard (GitHub Actions only), the CI Runs page, the server `ci` module, and pull-based ingest of `devdigest-result` artifacts, verified against GitHub's run record. The runner now writes repository, repository_id, run_id and head_sha. It was verified live on `andy-dendy-repo/devdigest-ci-demo`. Follow-ups: filter `source='ci'` runs in the PR views, and add CI for `agent-runner/`.

## Open Questions
<!-- Unresolved or unverified items. -->
- **2026-11-26 — Should the onion layer check gate CI?** It is not in `server-unit.yml` / `reviewer-core.yml` yet. CI would need `npm ci` in reviewer-core before depcruise runs from `server/`, or the `resolvable` rule fails.
- **2026-12-01 — Should the server return the selected finding ids in `SmartDiff`?** Today client (`DiffTab/helpers.ts`) and server (`smart-diff/helpers.ts`) both implement latest-review-per-agent; a contract field would remove the duplicate rule. The PR list FINDINGS column still uses the single newest review.
- **2026-12-09 — Figma tools for spec-creator.** Its `tools:` allowlist has no Figma MCP tools because the Figma connector isn't authorized here; once it is, add the read tools' exact names to `.claude/agents/spec-creator.md`, or the agent can only read screenshots.
- **2026-12-09 — Do single MCP tool names work in an agent's `tools:`?** spec-creator lists `mcp__devdigest__get_findings` etc. (docs only show `mcp__<server>__*`); unverified until a post-restart run shows them in its tool list.
