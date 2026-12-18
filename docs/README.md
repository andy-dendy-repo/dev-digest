# docs/ — project-wide

**How things work now.** Design notes and decisions. Planned work goes in `../specs/`;
lessons go in `../INSIGHTS.md`; rules for agents go in `../AGENTS.md`.

Link to the README and code rather than restating them; this folder plus the README
is the single source of truth.

## Contents
- [agent-prompts/](agent-prompts/README.md) — system prompts for the built-in reviewer agents and guidance on choosing a model
- [m2-experiment.md](m2-experiment.md) — M2 live results: conventions extracted from this repo; API Contract Reviewer without vs with skills
- [intent-layer.md](intent-layer.md) — M3: how the PR intent is derived, stored, injected into reviews and used to filter findings
- [smart-diff.md](smart-diff.md) — M3: how Files changed groups files by role, picks the latest findings per agent and shows them inline
- [blast-radius.md](blast-radius.md) — M4: how the Overview card's blast radius (index read, no LLM) and Prior PRs (GitHub) are computed, degraded and exposed via MCP
- [project-context.md](project-context.md) — how repo documents are discovered, attached to agents/skills, injected into runs and shown in the trace
- [pr-brief.md](pr-brief.md) — how the PR Brief (summary, risks, review focus) is generated from computed facts, budgeted, validated, cached, marked stale and linked into Files changed
- [adr/](adr/0001-scope-filter.md) — 0001 scope filter · 0002 DocFetcher SSRF design · 0003 Smart Diff rule order · 0004 Blast radius grouping · 0005 Project context storage and source · 0006 PR Brief facts-only input and budget · 0007 PR Brief cache and staleness · 0008 PR Brief in-flight join and abandoned-call guard
- Multi-Agent Review: [server/docs/multi-agent-runs.md](../server/docs/multi-agent-runs.md) (API, grouping, ADR 0001) · [client/docs/multi-agent-review.md](../client/docs/multi-agent-review.md) (UI)
- [adr/0009](adr/0009-ci-results-pulled-and-verified.md) — Export to CI: results are pulled and verified against GitHub's run record, not pushed (see [server/docs/export-to-ci.md](../server/docs/export-to-ci.md))
- Module-level docs: `server/docs/` · `client/docs/` · `reviewer-core/docs/` · `e2e/docs/`

## Layout
- `architecture.md` — how this part is put together (diagrams welcome; mermaid renders on GitHub)
- `adr/NNNN-<decision>.md` — one file per architectural decision, numbered, never rewritten
  (supersede with a new ADR instead)

## ADR template
```markdown
# NNNN — <decision title>
**Status:** proposed | accepted | superseded by NNNN
**Date:** YYYY-MM-DD

## Context
Why a decision is needed; forces and constraints.

## Decision
What we chose.

## Consequences
What becomes easier, harder, or must be watched.
```
