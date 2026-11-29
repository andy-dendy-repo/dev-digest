# M2 — Conventions extractor
**Status:** done (pending review)
**Affected modules:** server · client · e2e · docs

## Goal
Turn a repository's unwritten house rules into a skill. The user runs one extraction,
reviews candidate conventions — each backed by a file and a code fragment that really
exist in the clone — accepts, rejects or edits them, and saves the accepted ones as a
`convention` skill that any agent can attach.

## Scope
- In:
  1. **Extraction.** `POST /repos/:id/conventions/extract`. Input is assembled by code,
     never by the model: the repo's root configs (tsconfig, eslint, prettier, editorconfig,
     biome) plus the top 12 files from `repoIntel.getConventionSamples()`. **One**
     structured call to the model configured for the `conventions` feature
     (Settings → feature models). Output: candidates `{rule, evidence_path,
     evidence_snippet, confidence}`.
  2. **Grounding.** Every candidate is checked by code before it is stored: the file must
     be one of the files sent, must be readable in the clone, and must contain the snippet
     (whitespace-tolerant, line by line). Ungrounded candidates are dropped and counted;
     the start/end lines of the snippet are recorded.
  3. **Review.** Page `/repos/:repoId/conventions` (Skills Lab → Conventions): a card per
     candidate with the rule (editable inline), the evidence `path:a-b` linking to the
     file on GitHub, the snippet, a confidence bar and *Accept* / *Reject*. Toolbar:
     *Run extraction* / *Re-scan*, *Deselect all*, `N of M accepted`, *Create skill*.
     Empty state before the first run; a readable error when a run fails.
  4. **Re-scan.** Replaces only *pending* candidates. Accepted and rejected ones are kept,
     and a new candidate whose rule matches a decided one is not inserted again.
  5. **Skill from accepted.** *Create skill* opens a modal with a server-built draft made
     from the **accepted** candidates only: name `<repo>-conventions`, a directive
     description, type, enabled, and a markdown body (one section per rule with its
     evidence). Everything is editable; *Cancel* stores nothing. The skill is saved with
     `type: convention`, `source: extracted` and `evidence_files`. Several skills: accept
     a subset, create, deselect, accept another subset, create again.
  6. **Use.** The skill is linked in the agent *Skills* tab (M2-skills) and shows in the
     run log and trace like any other skill.
  7. **New agent: API Contract Reviewer** — breaking changes, response schema, semver,
     deprecation. Created through the UI with four skills (`breaking-change`,
     `response-schema`, `semver-discipline`, `deprecation-policy`); `deprecation-policy`
     comes in through *Import from file*. Prompt mirrored in
     `docs/agent-prompts/api-contract-reviewer.md`, skill files in
     `examples/skills/api-contract/`. This reverses the M2-skills decision "no second new
     agent".
  8. **Experiment.** Demo PR #26 (renamed response fields, shorter route param) reviewed by
     API Contract Reviewer without and with its skills. Runbook + results in
     `docs/m2-experiment.md`.
- Out:
  - A second model call to pick files (the mock's old two-step design), background jobs,
    progress streaming, per-candidate re-generation.
  - Line-level history of where a convention came from (clones are shallow).
  - A versions UI, scheduling re-scans.

## Contracts
`@devdigest/shared`, both `vendor/shared` copies.

| Schema / route | Field | Meaning |
|---|---|---|
| `ConventionStatus` | `pending · accepted · rejected` | Review state. |
| `ConventionCandidate` | `+ status, evidence_start_line?, evidence_end_line?, created_at?` | `accepted` stays, derived from `status`. |
| `ConventionsView` (`GET /repos/:id/conventions`) | `candidates[], last_scan_at` | Ordered: confidence desc. |
| `ConventionExtractResult` (`POST /repos/:id/conventions/extract`) | `candidates[], sampled_files, dropped` | `dropped` = ungrounded. |
| `UpdateConventionRequest` (`PATCH /conventions/:id`) | `rule?, status?` | Edit / accept / reject. |
| `BulkConventionStatusRequest` (`PATCH /repos/:id/conventions`) | `ids[], status` | *Deselect all*. |
| `ConventionSkillDraft` (`GET /repos/:id/conventions/skill-draft`) | `name, description, type, body, convention_ids[]` | Accepted only; 422 when none. |
| `CreateConventionSkillRequest` (`POST /repos/:id/conventions/skill`) | `name, description, body, enabled, convention_ids[]` | Every id must be accepted in this repo (422); 409 on a name clash. Returns `Skill`. |

DB: migration on `conventions` adds `status text not null default 'pending'` (backfilled
from `accepted`, which is then dropped), `created_at`, `evidence_start_line`,
`evidence_end_line` and an index on `repo_id`.

## Acceptance criteria
P1:
- [x] Running extraction shows the found conventions on the page.
- [x] Each convention can be accepted or rejected.
- [x] A skill is created from the accepted conventions; rejected ones are not in it.
- [x] The skill can be linked to an agent and a review run with it.

P2:
- [x] Each convention has evidence from real code (file + fragment); the evidence links to the file on GitHub.
- [x] Candidates without evidence are dropped by code, without a model call.
- [x] Files are picked by code via `getConventionSamples()`; the model is called once per run.
- [x] Convention text and the skill (name, description, body) are editable before saving.
- [x] The skill is stored as `convention` / `extracted`; it is visible in the trace's skills block.
- [x] Server covered by a test with the LLM mock; `pnpm test` and `pnpm typecheck` green.
- [x] API Contract Reviewer exists with 4 skills; the PR describes the without/with-skills result.

P3:
- [x] Several skills can be built from accepted conventions.
- [x] At least one API Contract Reviewer skill was imported.
- [x] Re-scan does not duplicate accepted conventions.
- [x] Empty state before the first run and a clear error when a run fails.
- [x] Page texts come from `client/messages/en/conventions.json`; e2e flow `10-conventions` passes.

## Notes
- Implementation plan: [M2-conventions.plan.md](M2-conventions.plan.md)
- Prompt injection: sampled files are fenced with `wrapUntrusted`; the extracted skill is
  trusted (`source: extracted` is not vetting-gated) because the user reviewed every rule.
