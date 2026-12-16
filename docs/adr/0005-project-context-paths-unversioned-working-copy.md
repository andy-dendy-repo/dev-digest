# 0005 — Project context: paths in junction tables, unversioned, read from the default-branch working copy
**Status:** accepted
**Date:** 2026-12-09

## Context
Agents and skills need to carry repository documents into a review. Agent and skill rows are versioned
(`AgentsRepository.update`, `replaceSkillLinks`, skill body edits bump a version), and attaching a document
must not create a new version. A run also needs a source for the text that works without GitHub calls. See
[project-context.md](../project-context.md).

## Decision
- **Paths in two junction tables**, `agent_context_paths` and `skill_context_paths`
  (`server/src/db/schema/project-context.ts`): `(owner_id, path, position)`, cascade on owner delete.
  The repository never writes the `agents` or `skills` rows, so there is no version bump
  (`server/src/modules/project-context/repository.ts`).
- **Paths only, no content.** The text is read at listing and run time, so edits to a document apply to the
  next run with no copy to refresh.
- **Source is the repo working copy** (`clone_path`), read through a realpath-contained reader
  (`server/src/platform/contained-read.ts`). The tree is the one the indexer syncs to the default branch, not
  the PR head.
- **Roots in env config** (`PROJECT_CONTEXT_ROOTS`), globs compiled in the domain without a dependency.
- **Alternatives rejected:**
  - A jsonb column on `agents` / `skills`: couples to the versioned row, and "used by" would need
    `jsonb_array_elements`.
  - Storing document content or versions on attach: stale copies and a version per edit.
  - Reading from GitHub at run time: network on every run, rate limits.
  - A DB settings row for roots: needs UI nobody asked for.

## Consequences
- Attaching, reordering and detaching never change an agent's or skill's version or past runs' provenance.
- A path can dangle: a document deleted or renamed on the default branch is skipped with reason `missing`
  and shown as "missing" in the UI.
- Documents that exist only in a PR branch are not injected.
- Every listing rescans and re-tokenizes (up to 1,000 files) because there is no cache.
- Paths in the tables are validated against the current roots on save only; changing the roots later can leave
  attached paths that no longer match.
