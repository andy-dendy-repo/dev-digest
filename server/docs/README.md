# docs/ — server/

**How things work now.** Design notes and decisions. Planned work goes in `../specs/`;
lessons go in `../INSIGHTS.md`; rules for agents go in `../AGENTS.md`.

Link to the README and code rather than restating them; this folder plus the README
is the single source of truth.

## Contents
- [multi-agent-runs.md](multi-agent-runs.md) — how a multi-agent review request resolves agents, fans out in parallel, derives parent status, groups findings and serves estimates
- [adr/](adr/0001-multi-agent-parent-status-and-nullable-link.md) — 0001 multi-agent parent: derived status, nullable child link
- [export-to-ci.md](export-to-ci.md) — Export to CI and authenticated ingest: PR export, generated workflow security, pull-based verified ingest, limits
- [adr/0002](adr/0002-agent-manifest-json-in-yaml.md) — agent manifest written as JSON-in-YAML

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
