# docs/ — client/

**How things work now.** Design notes and decisions. Planned work goes in `../specs/`;
lessons go in `../INSIGHTS.md`; rules for agents go in `../AGENTS.md`.

Link to the README and code rather than restating them; this folder plus the README
is the single source of truth.

## Contents
- [multi-agent-review.md](multi-agent-review.md) — the PR-page agent picker, `/multi-agent-review` (recent runs, Configure run) and the results page (Columns | Tabs, disagreements, live logs)
- [export-to-ci-ui.md](export-to-ci-ui.md) — agent CI tab, Export to CI wizard and CI Runs page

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
