# M2 — Conventions extractor: implementation plan

Spec: [M2-conventions.md](M2-conventions.md)

## Context
Plumbing that already existed:
- Table `conventions` (`server/src/db/schema/knowledge.ts`, migration 0000) with an `accepted` boolean only.
- Contract `ConventionCandidate` (`contracts/knowledge.ts`); `SkillType 'convention'`, `SkillSource 'extracted'`; `skills.evidence_files`.
- Feature model `conventions` (`contracts/platform.ts`, `settings/feature-models.ts`).
- `repoIntel.getConventionSamples(repoId, n)` — ranked paths minus tests/configs/migrations.
- `CloneReader.readFile` (null on refusal / missing) and `wrapUntrusted`.
- `MockLLMProvider.structuredBySchema`.
- `client/messages/en/conventions.json`, `activeKeyFor` → `conventions`, `githubBlobUrl`.

Missing: a module, routes, the page, a nav item, the client namespace, e2e.

## Decisions
- **Status column instead of a boolean.** Pending and rejected must differ (UI and re-scan). `accepted` is dropped from the table and kept in the contract as a derived field.
- **One synchronous model call.** Extraction is a single structured call (`schemaName: 'ConventionExtraction'`), rate-limited, ~120 s timeout. No job queue.
- **Grounding is pure code** (`helpers.ts › groundCandidates`): path ∈ sent files, file readable, snippet found line-by-line ignoring indentation and blank lines. Lines are recorded for the GitHub link.
- **Re-scan** deletes pending rows and skips candidates whose normalised rule equals a decided one — one transaction in the repository.
- **Draft on the server** (`buildSkillDraft`) so "rejected never get in" is enforced and tested where the data lives; the modal only edits it.
- **Skill creation reuses the skills service** (name clash → 409, version row). `NewSkill.evidenceFiles` is added.
- **Many skills** = accept a subset → create → deselect → accept another subset.
- **API Contract Reviewer is created through the UI**, not seeded — the task asks for that path; its texts live in `docs/agent-prompts/` and `examples/skills/api-contract/`.

## Steps (stacked PRs)
1. `feat/m2-conventions-spec` — this spec + plan.
2. `feat/m2-conventions-server` — migration, contracts, `modules/conventions/`, tests (helpers unit + `conventions.it.test.ts` with the LLM mock).
3. `feat/m2-conventions-ui` — page, cards, skill modal, hooks, nav, i18n, client tests; `MarkdownEditor` promoted to `components/skills/`.
4. `feat/m2-conventions-seed-e2e` — seeded candidates for `acme/payments-api`, e2e flow 10.
5. `feat/m2-api-contract-reviewer` — agent prompt, four skill files (one import package), `docs/m2-experiment.md` with results.
