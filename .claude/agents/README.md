# Agents

Project subagents for Claude Code. Each file here is one agent: its frontmatter sets the model and
permissions, its body holds the prompt. This README is the map; the rules live in the agent files.
Claude Code loads agents when a session starts (restart after adding one; check with `/agents`).

## Flow
```
spec (specs/<name>.md)
  → planner      → Development Plan  → saved by the main session as specs/<name>.plan.md, approved by you
  → implementer  → code + tests + Implementation Report   (one step range / PR slice at a time)
  → architecture & security review agents (separate, not in this set yet)
  → pr-self-review skill → gh pr create (blocked by the gate until the verdict passes)
researcher — on demand at any step, for a concrete question about the repo or external sources
```
Agents never talk to each other or to you directly: each returns its report to the main session,
which relays questions and passes artifacts on.

## Catalog
| Agent | Responsibility | Model | Permissions | Input | Output |
|---|---|---|---|---|---|
| [researcher](researcher.md) | Answer one concrete question about the repo or external sources | sonnet | Read-only: Read, Grep, Glob, Bash (read-only by prompt), WebSearch, WebFetch. No Write/Edit/Skill/Agent | A concrete question | Research report: answer, findings + evidence, sources, **Not found** |
| [planner](planner.md) | Turn a ready spec into a step-by-step Development Plan that respects modules, skills, INSIGHTS and architecture rules | opus | Strictly read-only: Read, Grep, Glob. No Bash/Write/Edit/Skill/Agent/web | `specs/<name>.md` (+ module AGENTS.md / INSIGHTS.md) | Development Plan text (Context · Decisions · Constraints · Insights applied · Skills check · PR slicing · Steps with Done-when · Verification · Out of scope · Risks) |
| [implementer](implementer.md) | Execute an approved plan in client/, server/, reviewer-core/; apply the skills for each area; run the module checks; self-check only against the plan | sonnet | Read, Grep, Glob, Edit, Write, Bash. No Skill/Agent/web | `specs/<name>.plan.md` + step range | Code + tests, Implementation Report (Steps · Skills applied · Deviations · Checks with command/result · Not done · Handoff to reviewers · Insight candidates) |

All three return `## Clarification needed` (max 3 questions) instead of working when the task is vague;
subagents cannot ask you themselves.

## Skills planner and implementer apply
Both preload `onion-architecture` and `frontend-ui-architecture` (`skills:` in frontmatter) and read the
rest by area, so the plan is written against the same rules the code is written to. Neither has the
Skill tool, so workflow and review skills can't run inside them.

| Area | Skills |
|---|---|
| Backend / client architecture | onion-architecture · frontend-ui-architecture (preloaded) |
| Client UI · client tests | react-best-practices, next-best-practices · react-testing-library |
| Server HTTP · server DB | fastify-best-practices · drizzle-orm-patterns, postgresql-table-design |
| Contracts / validation · all TS | zod · typescript-expert |

The table mirrors [`../skills/pr-self-review/skill-map.json`](../skills/pr-self-review/skill-map.json)
(the globs pr-self-review reviews against), minus `security`, which belongs to a separate review agent.
When a skill is added to skill-map, add it to this table and to both agent prompts.

## What implementer may not do
Commit, push, switch branches, open PRs, add dependencies, edit `.env*`, `client/src/vendor/shared/**`
(rsync from the server copy), existing migrations, `server/package.json`, `server/clones/**`, `.claude/**`.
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
[R] this repo: `AGENTS.md`, `TESTING.md`, `skill-map.json`, `specs/*.plan.md`

### planner
| Rule | Where | Source |
|---|---|---|
| Read-only enforced by the tool list, not the prompt | `tools`, `disallowedTools` | S1, S4 |
| No Skill / Agent tool: `skills:` doesn't restrict Skill, Agent is on by default | `disallowedTools` | S1 |
| Architecture skills preloaded; others read on demand (progressive disclosure) | `skills:`; Method step 3 | S1, S2, S3 |
| Description says when to delegate and when not | `description` | S1 |
| Returns questions instead of asking (no AskUserQuestion in subagents); no spec → ask | Step 0 | S1, R |
| Critical repo rules restated (subagent may not inherit CLAUDE.md) | Hard rules | S1 |
| Every step has Tests + Done-when; plan saved as a file and approved before execution | Output template | S3, S4 |
| Fixed output template (applied by analogy from skills guidance) | Output template | S3 |

### implementer
| Rule | Where | Source |
|---|---|---|
| Explicit tool allowlist; no Agent / web | `tools`, `disallowedTools` | S1 |
| No Skill tool: `skills:` only preloads, it doesn't restrict which skills run | `disallowedTools`, `skills:` | S1 |
| `permissionMode` left unset: auto/acceptEdits in the parent would override it | frontmatter (absent) | S1 |
| Reads only the skills for the areas the current step touches (progressive disclosure) | *Skills you apply*, Method step 2 | S2, S3, R |
| Checks after every step, from `skill-map.json → checks` and TESTING.md | Method step 4 | S3, S6, R |
| Evidence for every check (command, result, key output line) | Output *Checks* | S4 |
| Test first when the plan marks a step `[TDD]` | Method step 3 | S4 |
| No architecture/security self-review; hand hotspots to a fresh reviewer | Output *Handoff to reviewers* | S4 |
| Concise report, not raw logs | Output template | S1 |
| No orchestration, isolation or memory until needed | frontmatter (absent) | S6 |

Not source-backed (team choices): model per agent, 3 retries on a red check, stacked-PR slicing.

## Adding an agent
One file `<name>.md` with `name`, `description` (when to use / not use), `model`, an explicit `tools`
list; add a row to the catalog above. Only documented frontmatter fields: unknown ones are silently ignored [S1].
