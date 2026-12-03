# 0003 — Smart Diff: rules match boilerplate-first, groups display core-first
**Status:** accepted
**Date:** 2026-12-01

## Context
The Smart Diff classifier ([../smart-diff.md](../smart-diff.md)) assigns every changed file exactly one role. Many paths fit several roles: a snapshot under `__tests__/`, a markdown file under `.claude/`, `e2e/README.md`. The order in which rules are tried decides these cases, while the reader wants the groups listed core-first. Also, `dist/` and `build/` can appear at any depth in a monorepo-like layout, whereas `docs/` and `e2e/` are meaningful only at the repo root.

## Decision
- **Match order differs from display order.** Rules are tried `boilerplate` → `tests` → `wiring` → `docs` → `core` (fallback); groups are shown `core` → `tests` → `wiring` → `docs` → `boilerplate` (`server/src/modules/smart-diff/constants.ts`). The most specific "ignore this" signal wins first.
- **Three ambiguous cases are pinned** (table test `server/test/smart-diff-classify.test.ts`):
  - `__tests__/__snapshots__/x.snap` is `boilerplate` (generated, not a test to read).
  - `.claude/skills/security/SKILL.md` is `wiring` (`.claude/**` is tooling config, matched before the `**/*.md` docs rule).
  - `e2e/README.md` is `tests`, deliberately: everything under `e2e/` belongs to the e2e suite. Rejected alternative: `docs`.
- **Glob anchoring.** A pattern without `/` matches the basename at any depth; a pattern with `/` is root-anchored. `**/dist/**` and `**/build/**` match at any depth (owner decision 2026-12-01); `docs/**` and `e2e/**` are root-anchored, so `packages/x/docs/a.ts` is not docs.
- **Findings come from the latest review per agent**, not from one newest review. Each agent's newest `review`-kind review contributes its findings (`latestFindingsPerAgent`, `helpers.ts`; mirrored in the client). Rejected alternative: a single newest review across agents (`latestReviews`), which would hide every other agent's findings after one agent re-ran.

## Consequences
- Adding a rule means choosing its place in the match order; a new glob can steal files from later rules.
- Docs under `e2e/` and `.claude/` never appear in the Docs group; a reviewer looking for them finds them under Tests and Wiring.
- Nested `docs/` folders (for example `packages/x/docs/guide.txt`) fall through to `core`, except `*.md` files, which `**/*.md` sends to docs.
- Re-running one agent replaces only that agent's findings; the other agents' findings stay on screen and in the counters.
- A dismissed or accepted finding stays in the selection, so counters do not move when a user acts on it.
