# Skills

Reusable AI skills that provide specialized knowledge and workflows. Canonical location is `.claude/skills/`. Claude Code loads them natively; other agents reach them through the Skills section of the root [AGENTS.md](../../AGENTS.md). Shared with the team via version control.

## Catalog

| Skill | Scope | Description |
|-------|-------|-------------|
| [onion-architecture](onion-architecture/SKILL.md) | Backend | Onion rings for `server/` + `reviewer-core/`: ports, adapters, repositories, composition root; dependency-cruiser layer check |
| [fastify-best-practices](fastify-best-practices/SKILL.md) | Backend | Fastify routes, plugins, JSON-schema validation, error handling |
| [drizzle-orm-patterns](drizzle-orm-patterns/SKILL.md) | Backend | Drizzle schema, queries, relations, transactions, migrations |
| [postgresql-table-design](postgresql-table-design/SKILL.md) | Backend | Postgres schema design, data types, indexing, constraints |
| [next-best-practices](next-best-practices/SKILL.md) | Frontend | Next.js App Router, RSC boundaries, data fetching, optimization |
| [frontend-ui-architecture](frontend-ui-architecture/SKILL.md) | Frontend | Where code lives in `client/`: components, constants, helpers/lib, query hooks, import boundaries |
| [react-best-practices](react-best-practices/SKILL.md) | Frontend | React anti-patterns, state management, hooks rules |
| [react-testing-library](react-testing-library/SKILL.md) | Frontend | General-purpose React Testing Library guide with Vitest |
| [zod](zod/SKILL.md) | Full-stack | Zod schema validation, parsing, error handling, type inference |
| [typescript-expert](typescript-expert/SKILL.md) | Full-stack | Type-level programming, performance, tooling, migrations |
| [security](security/SKILL.md) | Full-stack | OWASP Top 10:2025, auth, injection, uploads, secrets |
| [mermaid-diagram](mermaid-diagram/SKILL.md) | Shared | Mermaid diagrams in markdown (flowcharts, sequence, ERD, …) |
| [pr-self-review](pr-self-review/SKILL.md) | Workflow | Pre-PR review of all local changes: routes each changed file to the skills above, runs layer check + typecheck; a critical finding blocks `gh pr create` via a hook |
| [engineering-insights](engineering-insights/SKILL.md) | Workflow | Capture / wrap-up / review non-obvious lessons into each module's INSIGHTS.md (append-only) |
| [sdd](sdd/SKILL.md) | Workflow | `/sdd` — the whole Spec Driven Development pipeline from one command: spec → plan (human gates) → per slice implement → architecture-review fix rounds → plan verification → docs → PR on request |
| [workflow-retro](workflow-retro/SKILL.md) | Workflow | Manual retro of a pipeline run: tokens, cache reads, tool calls, duration, parallelism per agent (`--deep` reads nested subagent transcripts); actions + a row in `docs/retros/ledger.md` |

## What Are Skills?

Skills are modular packages that extend the AI agent with specialized knowledge and workflows. Unlike rules (always applied) or agents (invoked for specific tasks), skills are loaded on-demand when the agent determines they're relevant.

### Skills vs Rules vs Commands vs Agents

| Type | Scope | Loaded | Purpose |
|------|-------|--------|---------|
| **Rules** (`.mdc`) | Project conventions | Always or by file pattern | Persistent guardrails |
| **Commands** (`.md`) | User actions | On `/command` invocation | Slash commands |
| **Skills** (`.md`) | Domain knowledge | On-demand by agent | Specialized knowledge |
| **Agents** (`.md`) | Workflows | Via Task tool | Subagent orchestration |

## Creating New Skills

Each skill has:

- `SKILL.md` — Main skill file with rules and conventions (required)
- `examples.md` — Code examples showing good/bad patterns (recommended)
- `references.md` — Sources and rationale (optional)
