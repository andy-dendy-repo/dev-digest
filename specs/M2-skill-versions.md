# M2 — Skill versions tab
**Status:** done (pending review)
**Affected modules:** server · client

## Goal
See how a skill's text changed over time and roll it back. The skill editor gets a
**Versions** tab next to Config and Preview. This reverses the M2-skills decision
"versions UI out of scope"; the data was already there (`skill_versions`, one row per
body change since M2-skills).

## Scope
- In:
  1. `GET /skills/:id/versions` — body snapshots, newest first, each with its
     `token_count` (current name/description + that body: what restoring it costs).
  2. `POST /skills/:id/versions/:version/restore` — the old body becomes current.
     History stays append-only: the restore is saved as a **new** version
     (current + 1); restoring the text that is already current changes nothing.
  3. Tab `/skills/:id?tab=versions`: a version list (vN, *current* badge, relative
     time, tokens, `+a −d` against the previous version) and a panel with
     **Changes** (line diff against the previous version, in the shared
     `DiffViewer`) or **Full text**, plus **Restore vN** behind a confirmation that
     names the new version number and warns about unsaved Config edits.
- Out:
  - Versioning name / description / type (only the body is versioned, as before).
  - Comparing two arbitrary versions; per-version run counts.

## Contracts
| Schema / route | Field | Meaning |
|---|---|---|
| `SkillVersion` (`GET /skills/:id/versions`) | `version, body, created_at, token_count?` | 404 for a skill outside the workspace. |
| `POST /skills/:id/versions/:version/restore` | → `Skill` | 404 when the version does not exist; 422 for a non-positive version. |

## Acceptance criteria
- [x] The skill editor has a Versions tab listing every body version, newest first, with the current one marked.
- [x] Selecting a version shows what it changed against the previous one, or its full text.
- [x] Restoring an old version makes its text current as a new version; the older history is kept.
- [x] Covered by server (hermetic + Postgres) and client tests.
