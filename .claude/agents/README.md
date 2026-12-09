# Agents

Project subagents for Claude Code. Each file here is one agent: its frontmatter sets the model and
permissions, its body holds the prompt. This README is the map; the rules live in the agent files.
Agent files are loaded at session start: after adding or editing one here, restart the session
(the Agent tool reports "Agent type '<name>' not found" until then).

## Flow
```
idea / design sources
  → spec-creator           → six clarification categories · live state via devdigest-mcp · ║ researcher × N
                           → phase 1: blocking questions only (nothing written) → you answer
                           → phase 2: spec draft (specs/ or <module>/specs/<date>-<feature>.md), unknowns as [NEEDS CLARIFICATION]
                           → you answer (main session relays, spec-creator folds answers in) → you review and set Status: approved
  → implementation-planner → ║ researcher × N → plan: tasks T<n> → AC-n → test, recommendations, execution modes
                           → saved by the main session as <spec>.plan.md
                           → the main session asks you: single-agent or multi-agent execution? → you approve the plan
  → [test-writer]          → optional: failing tests first for [TDD] tasks, derived from the ACs (otherwise implementer writes them)
  → implementer            → code + tests + Implementation Report   (one task range / PR slice at a time)
  → architecture-reviewer  → boundary findings with evidence   (security reviewer: not in this set yet)
      ↳ verified blocker/major → implementer fix round → re-review (≤ 3 rounds; same findings twice → you decide)
  → plan-verifier          → final plan task, read-only: every task and AC Met / Partial / Not met / Not verifiable,
                             traceability matrix AC → task → test → commit
      ↳ gaps → implementer; missing or weak tests → test-writer
  → doc-writer             → "how it works now" pages, ADRs, diagrams in docs/
  → pr-self-review skill → gh pr create (blocked by the gate until the verdict passes)
  → workflow-retro skill   → manual: cost and shape of the run → actions + a row in docs/retros/ledger.md
researcher — on demand at any step, for a concrete question about the repo or external sources
```
**One command:** `/sdd <spec | requirements> [--design …]` ([skill](../skills/sdd/SKILL.md)) runs this
whole flow: the main session handles the human gates (spec questions, spec approval, plan approval, PR),
and [`../workflows/sdd-build.js`](../workflows/sdd-build.js) runs implementer → architecture-reviewer ⇄
fix rounds → plan-verifier ⇄ gap fixes → doc-writer on its own, committing after each step.

`║ researcher × N` — spec-creator and implementation-planner have the `Agent` tool and send each
research question to its own `researcher` in parallel; they get conclusions with `path:line`, not raw
searches. No other agent spawns agents. Agents never talk to you directly: each returns its report to
the main session, which relays questions and passes artifacts on.

## Catalog
| Agent | Responsibility | Model | Permissions | Input | Output |
|---|---|---|---|---|---|
| [researcher](researcher.md) | Answer one concrete question about the repo or external sources | sonnet | Read-only: Read, Grep, Glob, Bash through `guard.mjs research-bash`, WebSearch, WebFetch. No Write/Edit/Skill/Agent | A concrete question | Research report: answer, findings + evidence, sources, **Not found** |
| [spec-creator](spec-creator.md) | Write a feature spec (what and why, EARS ACs with AC-IDs) from an idea and the design sources you give; clarify along six categories; mark unknowns `[NEEDS CLARIFICATION]`; review the design for gaps, corner cases, module interactions and UX | opus | Read, Grep, Glob, Edit, Write, Bash, **Agent** (→ researcher), WebFetch, devdigest-mcp read tools (`get_findings`, `get_blast_radius`, `get_conventions`, `list_agents`; not `run_agent_on_pr`). **Writes one spec file — by prompt, no hook.** Bash through `guard.mjs readonly-bash`. Preloads 6 project-knowledge skills | A feature request + design sources (text, screenshots, existing `client/` pages) | Phase 1: Blocking questions. Phase 2: `specs/` or `<module>/specs/<YYYY-MM-DD>-<feature>.md` (`draft`) + report (Spec written · Needs clarification · UX proposals · Facts used · Not verified · Insight candidates) |
| [implementation-planner](implementation-planner.md) | Turn an approved spec into an implementation plan (how and in what order) that respects modules, skills, INSIGHTS and architecture rules; every task → AC-ID → test; recommend better ways; lay out single- and multi-agent execution; final task is plan-verifier. Doesn't clarify requirements or write specs | opus | Read-only: Read, Grep, Glob, **Agent** (→ researcher). No Bash/Write/Edit/Skill/web. Preloads the 10 implementation skills | `specs/<name>.md` or `<module>/specs/<name>.md` with `Status: approved`, no `[NEEDS CLARIFICATION]` | Plan text, saved next to the spec as `<name>.plan.md` (Questions for the user · Recommendations · Context · Decisions · Constraints · Insights applied · Skills check · PR slicing · Execution mode · Tasks `T<n> → AC → test` with Done-when · Verify task · Traceability matrix · Verification · Out of scope · Risks · Wrap-up) |
| [implementer](implementer.md) | Execute an approved plan in client/, server/, reviewer-core/, mcp/, e2e/, docs/agent-prompts/; apply the skills for each file; run the module checks; self-check only against the plan | sonnet | Read, Grep, Glob, Edit, Write, Bash. No Skill/Agent/web. Preloads the 10 implementation skills | `<name>.plan.md` + task range | Code + tests, Implementation Report (Steps · Skills applied · Deviations · Checks with command/result · Tests added/changed · Not done · Handoff to reviewers · Insight candidates) |
| [test-writer](test-writer.md) | Write and run tests for client/, server/, reviewer-core/, e2e/ from the spec/plan; prove each new test can fail | sonnet | Read, Grep, Glob, Edit, Write, Bash. **Writes test files only** and Bash allowlist — both enforced by `guard.mjs` (`test-paths`, `test-bash`). No Skill/Agent/web. Preloads 4 testing-relevant skills | A plan step, plan-verifier gaps, or a file | Tests + report (Tests added · Checks · Mutation check · Red by design · Bugs found · Needs from implementer) |
| [plan-verifier](plan-verifier.md) | Final plan task: check finished code against every task, Done-when and spec acceptance criterion, and the AC → task → test → commit matrix; no general advice | sonnet | **No write access, enforced:** Read, Grep, Glob, Bash through `guard.mjs readonly-bash`; Write/Edit disallowed. No skills | `<name>.plan.md` + task range (+ Implementation Report) | Verification table (ID · requirement · status · evidence) · Gaps · Weak tests · Unplanned changes · Checks run |
| [architecture-reviewer](architecture-reviewer.md) | Check Onion ring boundaries (server/, reviewer-core/) and client folder/import direction; fitness functions first | sonnet | **No write access, enforced:** Read, Grep, Glob, Bash through `guard.mjs readonly-bash`; Write/Edit disallowed. Preloads onion-architecture, frontend-ui-architecture | A git range (+ plan for its hotspots) | Findings `[V\|S] id · severity · confidence` with Rule / Where / Evidence / Ring / Fix · Fitness functions · Pre-existing · Not checked |
| [doc-writer](doc-writer.md) | Document implemented features; turn plans and other material into docs with Mermaid diagrams and ADRs in the right docs/ section | sonnet | Read, Grep, Glob, Edit, Write. **Writes docs folders only**, enforced by `guard.mjs doc-paths`. No Bash/Skill/Agent/web. Preloads mermaid-diagram | Plan / spec / PR / notes + the implemented code | Pages written · ADRs · Diagrams · Left in spec · Unverified · Suggested edits |

All agents return `## Clarification needed` (max 3 questions) instead of working when the task is
vague; subagents cannot ask you themselves.

## Skills
Each agent preloads skills via `skills:` in frontmatter (preloading doesn't need the Skill tool, and
no agent has it in `tools:`, so none can load other skills mid-run). Globs in the prompts are copied from
[`../skills/pr-self-review/skill-map.json`](../skills/pr-self-review/skill-map.json), the map
pr-self-review reviews against; when they disagree, skill-map wins.

| Agent | Preloaded | Why | Left out on purpose |
|---|---|---|---|
| implementation-planner, implementer | all ten implementation skills (~105 KB, ≈26k tokens per run) | the plan is written against the same rules the code is written to | `security`, workflows, `mermaid-diagram` |
| test-writer | react-testing-library · frontend-ui-architecture · onion-architecture · fastify-best-practices | the skills skill-map routes to test files; `app.inject` route tests | typescript-expert, zod (skill-map excludes tests), drizzle (`.it` tests use `server/test/helpers/pg.ts`), security |
| architecture-reviewer | onion-architecture · frontend-ui-architecture | where code lives and which way imports point, plus the layer-check rules | "how to write" skills, security |
| plan-verifier | — | the plan and the spec are the only criteria; skills would pull it toward general advice | all |
| doc-writer | mermaid-diagram | diagrams that render on GitHub | code skills |
| researcher | — | answers questions, applies no rules | all |
| spec-creator | onion-architecture · frontend-ui-architecture · security · mermaid-diagram · zod · engineering-insights | project knowledge, not code rules: module boundaries, UI/UX structure, untrusted input and security requirements, flow diagrams, contract shape, where each module's pitfalls are recorded. `security`, `onion-architecture` and `zod` back required spec sections — keep them | "how to write code" skills (react/next/fastify/drizzle/postgres/typescript, testing) |

| Area (implementation-planner / implementer) | Skills |
|---|---|
| Backend / client architecture | onion-architecture · frontend-ui-architecture |
| Client UI · client tests | react-best-practices, next-best-practices · react-testing-library |
| Server HTTP · server DB | fastify-best-practices · drizzle-orm-patterns, postgresql-table-design |
| Contracts / validation · all TS | zod · typescript-expert |

Not preloaded anywhere: `security` (a future security-reviewer owns it) and the workflows
`pr-self-review`, `engineering-insights` (the main session runs them).
When a skill is added to skill-map, add it to `skills:` and the table of every agent whose files it governs.

Agents still inherit `CLAUDE.md` / `AGENTS.md`, which ask every agent to run the insights wrap-up and
follow matching skills; every prompt explicitly overrides that (agents report *Insight candidates*
instead of editing `INSIGHTS.md`). That override is prompt-level, not enforced.

## How permissions are enforced
| What | Enforced by | Applies to |
|---|---|---|
| Which tools exist (no Skill for anyone; no Agent/web except below; no Write/Edit for reviewers) | `tools` / `disallowedTools` | all |
| `Agent` may spawn only `researcher` (the `Agent(type)` list is ignored in subagents, so a hook checks `subagent_type`) | `guard.mjs agent-researcher` | spec-creator, implementation-planner |
| WebFetch / WebSearch | `tools` | researcher (both), spec-creator (WebFetch, for URLs the user gives) |
| Bash: read, search (`grep`, `git grep` with read-only flags only — no `-O` pager, long flags spelled out) and check commands only | [`hooks/guard.mjs`](hooks/guard.mjs) `readonly-bash` via frontmatter `hooks: PreToolUse` | plan-verifier, architecture-reviewer, spec-creator |
| Bash: the same + [`hooks/mutate.mjs`](hooks/mutate.mjs) | `guard.mjs test-bash` | test-writer |
| Bash: the same + `cat`/`wc`/`head`/`tail` (no `-f`) + read-only `gh` (view/list/diff/checks/status, `gh api` GET) | `guard.mjs research-bash` | researcher |
| Edit/Write only to test files | `guard.mjs test-paths` | test-writer |
| Edit/Write only to `specs/*.md` and `<module>/specs/*.md` (no plans, READMEs, `e2e/specs`) | **prompt only, by choice** (no hook) | spec-creator |
| Edit/Write only to `docs/**` (not `docs/agent-prompts/**`) and `<module>/docs/**` | `guard.mjs doc-paths` | doc-writer |
| `gh pr create/merge` only after a passing self-review | pr-self-review gate in `.claude/settings.json` | everyone |
| No commits, no dependencies, no `INSIGHTS.md` | prompt only | implementer, test-writer, doc-writer, spec-creator |

Frontmatter hooks run only while that subagent is active [H1]; the project-level gate in
`.claude/settings.json` runs as well, so PreToolUse hooks exist at two levels. `guard.mjs` is
fail-closed (unknown profile, unreadable payload or missing skill-map → block), treats
`.claude/worktrees/<id>/` as its own repo root (Agent `isolation: "worktree"` checkouts are cut from
`main`, so they may not even contain the guard), and rejects every shell construct except one
`cd <module> && ` prefix: no pipes, redirects, `;`, `$`, backticks, `--fix`, `-u`, installs.
Tests: `node --test .claude/agents/hooks/*.test.mjs` (Node 25 doesn't accept the directory form).

`mutate.mjs` is the smallest dependency-free form of mutation testing [T4]: it runs the test unmutated,
replaces one string on one line of a production file, re-runs the test (KILLED / SURVIVED) and always
restores the file (finally, SIGINT/SIGTERM, and a backup restored on the next run after a hard kill),
then checks the sha256.

`permissionMode` is not used: a parent session in `acceptEdits`, `auto` or `bypassPermissions` mode
overrides it [S1].

**Residual risk:** allowed check commands still run repository code — `pnpm test` writes caches and
testcontainers starts Docker containers. Project hooks run only after you accept the workspace trust
dialog [H1].

## What implementer may not do
Commit, push, switch branches, open PRs, add dependencies, edit `INSIGHTS.md`, run pr-self-review,
edit `.env*`, `client/src/vendor/shared/**` (rsync from the server copy), existing migrations,
`server/package.json`, `server/clones/**`, `.claude/**`.
These rules live in its prompt. What is enforced: the tool list (no Skill/Agent/web), the pr-self-review
gate on `gh pr create/merge` (`.claude/settings.json`), and your session's permission mode.

## Where the rules come from
Sources (fetched 2026-11-29):
[S1] [Create custom subagents](https://code.claude.com/docs/en/sub-agents) ·
[S2] [Extend Claude with skills](https://code.claude.com/docs/en/skills) ·
[S3] [Skill authoring best practices](https://platform.claude.com/docs/en/agents-and-tools/agent-skills/best-practices) ·
[S4] [Best practices for Claude Code](https://code.claude.com/docs/en/best-practices) ·
[S5] [Equipping agents with Agent Skills](https://www.anthropic.com/engineering/equipping-agents-for-the-real-world-with-agent-skills) (2025-10-16) ·
[S6] [Building effective agents](https://www.anthropic.com/engineering/building-effective-agents) (2024-12-19) ·
[H1] [Hooks reference](https://code.claude.com/docs/en/hooks) ·
[R] this repo: `AGENTS.md`, `TESTING.md`, `skill-map.json`, `specs/*.plan.md`, `docs/README.md`

Testing: [T2] [Testing Library — query priority](https://testing-library.com/docs/queries/about/#priority) ·
[T3] [The Testing Trophy and Testing Classifications](https://kentcdodds.com/blog/the-testing-trophy-and-testing-classifications) (Kent C. Dodds) ·
[T4] [Stryker — mutation testing](https://stryker-mutator.io/docs/)

Architecture: [A1] [The Clean Architecture](https://blog.cleancoder.com/uncle-bob/2012/08/13/the-clean-architecture.html) (Robert C. Martin, 2012) ·
[A2] [The Onion Architecture, part 1](https://jeffreypalermo.com/2008/07/the-onion-architecture-part-1/) (Jeffrey Palermo, 2008) ·
[A3] [Hexagonal architecture](https://alistair.cockburn.us/hexagonal-architecture/) (Alistair Cockburn, 2005) ·
[A4] [ArchUnit user guide — onionArchitecture()](https://www.archunit.org/userguide/html/000_Index.html) ·
[A5] [Fitness function-driven development](https://www.thoughtworks.com/en-us/insights/articles/fitness-function-driven-development) (Thoughtworks) ·
[A6] [dependency-cruiser rules tutorial](https://github.com/sverweij/dependency-cruiser/blob/main/doc/rules-tutorial.md) ·
[A7] [anthropics/claude-code-security-review](https://github.com/anthropics/claude-code-security-review)

Documentation: [D1] [Diátaxis — start here](https://diataxis.fr/start-here/) · [D2] [Diátaxis compass](https://diataxis.fr/compass/) ·
[D3] [Documenting architecture decisions](https://cognitect.com/blog/2011/11/15/documenting-architecture-decisions) (Michael Nygard, 2011) ·
[D4] [adr.github.io](https://adr.github.io/) · [D5] [C4 model — diagrams](https://c4model.com/diagrams) ·
[D6] [Google developer style — highlights](https://developers.google.com/style/highlights) · [D7] [Google — tense](https://developers.google.com/style/tense) ·
[D8] [GitHub — creating diagrams](https://docs.github.com/en/get-started/writing-on-github/working-with-advanced-formatting/creating-diagrams) ·
[D9] [Mermaid syntax reference](https://mermaid.js.org/intro/syntax-reference.html)

### implementation-planner
| Rule | Where | Source |
|---|---|---|
| Read-only enforced by the tool list, not the prompt | `tools`, `disallowedTools` | S1, S4 |
| No Skill tool (`skills:` doesn't restrict Skill); `Agent` only to send research to parallel `researcher` subagents — the `Agent(type)` list is ignored in subagents, so `guard.mjs agent-researcher` blocks every other type and the planner stays read-only | `tools`, `disallowedTools`, `hooks` | S1, H1, L5 |
| Implementation skills preloaded with `skills:` (preload doesn't need the Skill tool) | `skills:` | S1 |
| Description says when to delegate and when not | `description` | S1 |
| Returns questions instead of asking (no AskUserQuestion in subagents); no spec → ask | Step 0 | S1, R |
| Critical repo rules restated, and inherited CLAUDE.md workflow steps overridden (subagents load CLAUDE.md unless `omitClaudeMd`) | Hard rules | S1 |
| Every task `T<n> → AC-n → test` has Tests + Done-when, one bullet per criterion so plan-verifier can check each; traceability matrix; final task is the read-only plan-verifier; plan saved as a file and approved before execution | Output template, Method 7 | S3, S4, L5 |
| Fixed output template (applied by analogy from skills guidance) | Output template | S3 |
| Doesn't clarify requirements or write specs: a spec that isn't `approved`, has `[NEEDS CLARIFICATION]`, or has an unplannable AC goes back to spec-creator | Hard rules, Step 0 | L5, R |
| Recommendations are proposals until the user accepts them | Hard rules, Output | team choice (no source) |
| Both single- and multi-agent layouts in every plan; the user picks, asked first | Method 6, Output | S6, team choice |

### implementer
| Rule | Where | Source |
|---|---|---|
| Explicit tool allowlist; no Agent / web | `tools`, `disallowedTools` | S1 |
| No Skill tool: `skills:` only preloads, it doesn't restrict which skills run | `disallowedTools`, `skills:` | S1 |
| `permissionMode` left unset: auto/acceptEdits in the parent would override it | frontmatter (absent) | S1 |
| All implementation skills preloaded; each applied only to the files its skill-map globs match | `skills:`, *Skills you apply* | S1, R |
| Doesn't edit INSIGHTS.md or run review flows, despite inherited AGENTS.md | Hard rules | S1, S4 |
| Checks after every step, from `skill-map.json → checks` and TESTING.md | Method step 4 | S3, S6, R |
| Evidence for every check (command, result, key output line) | Output *Checks* | S4 |
| Test first when the plan marks a step `[TDD]` | Method step 3 | S4 |
| No architecture/security self-review; hand hotspots to fresh reviewers by name | Output *Handoff to reviewers* | S4 |
| Concise report, not raw logs | Output template | S1 |
| No orchestration, isolation or memory until needed | frontmatter (absent) | S6 |

### test-writer
| Rule | Where | Source |
|---|---|---|
| Write scope (test files) and Bash allowlist enforced by subagent-scoped PreToolUse hooks, exit 2 blocks | `hooks`, `guard.mjs` | S1, H1 |
| Failing test first for new behaviour; see it fail before the implementer makes it green | Method step 3 | S4 |
| Cases from the spec/plan, not from the implementation; never weaken assertions to go green | Hard rules | S4 (inference — no verbatim source) |
| No tests for impossible cases ("a reviewer asked to find problems will always find something") | Hard rules | S4 |
| Test level by confidence per cost; tests resemble how the software is used | Method step 2 | T3, R (`TESTING.md`) |
| RTL query priority: `getByRole` first, `getByTestId` last | *Skills you apply* | T2 |
| Prove the test can fail: one tool-applied mutation, KILLED / SURVIVED; coverage ≠ effectiveness | Method step 4, `mutate.mjs` | T4 |
| Evidence for every check (command, result, key line) | Output *Checks* | S4 |
| Repo exceptions: `renderWithProviders`, `vi.mock` hooks instead of MSW; Docker-less `.it` = skipped | *Skills you apply*, Method step 5 | R (`client/INSIGHTS.md`, `TESTING.md`) |

### plan-verifier
| Rule | Where | Source |
|---|---|---|
| Fresh-context reviewer that can't edit anything; "compare against SPEC.md" | `tools`, `disallowedTools`, `hooks` | S4, S1, H1 |
| Clear evaluation criteria (the plan and spec only); ground truth from tool results | Hard rules, Method step 3 | S6 |
| The Implementation Report is a claim — re-run the checks; ask for evidence, not "all tests pass" | Hard rules | S4 |
| One row per requirement; statuses Met / Partial / Not met / Not verifiable; no evidence → not Met | Method steps 2–4 | team synthesis (no source) |
| Every finding names a requirement ID and a path; "no gaps" is valid | Hard rules | S4 (+ team synthesis) |
| Weak tests flagged with a mutation for test-writer | Method step 5 | T4 |

### architecture-reviewer
| Rule | Where | Source |
|---|---|---|
| No write access enforced by tools + Bash hook, not by the prompt | `disallowedTools`, `hooks` | S1, S4, H1 |
| Dependencies point inward; the core defines ports, the outer rings implement them | *Rules you apply* | A1, A2 |
| No framework/DB/SDK types in ports; only simple data crosses boundaries | Method step 3 | A3, A1 |
| Adapters don't depend on adapters; `new Concrete` only in the composition root | Method step 3 | A4, R (onion-architecture) |
| Fitness functions first and authoritative; review what they can't see; cite the rule `name` | Method step 2 | A5, A6 |
| Second-pass filter drops generic or unproven findings; Verified vs Suspected | Method step 4, Output | A7, S4 |
| Severity scale and the V/S split | Output | team synthesis (no source) |

### doc-writer
| Rule | Where | Source |
|---|---|---|
| Write scope (docs folders, not agent prompts) enforced by a PreToolUse hook | `hooks`, `guard.mjs` | S1, H1 |
| Docs = how it works now; planned work stays in specs | Hard rules | R (`docs/README.md`) |
| Present tense, no announcing plans, descriptive links | Hard rules | D6, D7 |
| One page, one type (explanation / reference / how-to) | Hard rules, *Where things go* | D1, D2 |
| ADRs: one per decision, immutable, superseded by a new one, numbers never reused | Hard rules, *Where things go* | D3, D4, R |
| C4 levels 1–2 for structure, sequence diagrams for runtime | *Diagrams* | D5 |
| Mermaid that renders on GitHub: fenced block, long-standing types, quoting | *Diagrams* | D8, D9 |
| The "material → location" table and plan → docs conversion | *Where things go*, Method | team synthesis (no source) |

### spec-creator
| Rule | Where | Source |
|---|---|---|
| Acceptance criteria in EARS: five patterns, one response per requirement | *EARS*, `specs/README.md` | E1 |
| Blocking questions first, nothing written; other unknowns inline as `[NEEDS CLARIFICATION]`, never guessed | Phase 1, Hard rules | S1 (subagents can't ask), L5 |
| Six clarification categories (Data & loading · Display & sorting · Interactions · State & persistence · Feedback · Edge cases) | *The six clarification categories* | L5 (a DevDigest checklist, not an SDD standard) |
| Live state through devdigest-mcp read tools only; research delegated to parallel `researcher` subagents, conclusions back with evidence | `tools`, *Tools and delegation* | L5, S1 (nested subagents, depth ≤ 3) |
| Provenance tags `[reused]` / `[deterministic]` / `[new: n LLM calls]` | Phase 2 step 4, `specs/README.md` | L5 |
| Never sets `approved`; assumptions and invented UX improvements go to the user | Hard rules | team choice (no source) |
| What, not how: workflows, module interactions and contracts allowed; no implementation detail | Hard rules | R (`specs/README.md`), team choice |
| Write scope by prompt, not by hook (accepted risk); read-only Bash (`readonly-bash`) and researcher-only `Agent` (`agent-researcher`) enforced by hooks, since it reads untrusted design sources — and researcher's own Bash is guarded (`research-bash`), so delegation can't escape the guard | Hard rules, `hooks` | team choice, S1, H1 |
| Design review checklist (states, failures, ownership, MCP parity, i18n/a11y) | *Design review checklist* | team synthesis (no source) |

Requirements: [E1] [EARS — Easy Approach to Requirements Syntax](https://www.researchgate.net/profile/Alistair_Mavin/publication/224079416_Easy_approach_to_requirements_syntax_EARS/links/568ce3bf08aeb488ea311990/Easy-approach-to-requirements-syntax-EARS.pdf)
(Mavin, Wilkinson, Harwood, Novak — IEEE RE'09, 2009) ·
[L5] course lesson L05 "Spec-Driven Development on Full Harness" (Notion, private) — SDD pipeline, six
categories, `[NEEDS CLARIFICATION]`, provenance tags, task → AC mapping, workflow-retro

Models: `architecture-reviewer` and `plan-verifier` run on Sonnet to keep long pipeline runs within
budget (L5); compare with `workflow-retro` before moving them back.

Not source-backed (team choices): model per agent (except the L5 budget note: architecture-reviewer and plan-verifier on Sonnet), 3 retries on a red check, stacked-PR slicing,
the `guard.mjs` allowlist.

## Adding an agent
One file `<name>.md` with `name`, `description` (when to use / not use), `model`, an explicit `tools`
list; add a row to the catalog above. Only documented frontmatter fields: unknown ones are silently
ignored [S1]. To restrict Bash or the write scope, add a `hooks: PreToolUse` entry that runs
`hooks/guard.mjs <profile>` (add a profile and its tests there if none fits) rather than relying on
the prompt. (`spec-creator` is the deliberate exception: its write scope is prompt-only; its Bash is guarded.)
