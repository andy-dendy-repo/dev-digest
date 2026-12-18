# INSIGHTS — reviewer-core/

Non-obvious lessons for this module, read before non-trivial work here.
**Append-only:** add entries at the end of a section; never rewrite or delete (corrections → `Supersedes "<title>" (<date>): …`).
Entry format: `- **YYYY-MM-DD — <title>.** <Do/avoid X> when <context>, because <why>. (\`path\`)`
Record with `/engineering-insights` (capture · wrap-up · review). Rules belong in `AGENTS.md`, design in `docs/`.

## What Works
<!-- Approaches and solutions that proved themselves. -->

## What Doesn't Work
<!-- Dead ends and antipatterns — always with WHY. Most-skipped, most valuable. -->
- **2026-11-21 — Keyword/denylist scanning of untrusted text as an injection defense.** Don't add text filters against prompt injection; strengthen `INJECTION_GUARD` / `wrapUntrusted` fencing instead, because a denylist only catches one phrasing in one language and gives false confidence (grounding is the backstop). (`reviewer-core/src/prompt.ts`)

## Codebase Patterns
<!-- Non-default conventions and architecture decisions. -->
- **2026-12-09 — Repo-derived `wrapUntrusted` labels go through `safeDocLabel`.** `wrapUntrusted` does not escape its label; a file path in `source="…"` could break the fence. Whitelist (`[A-Za-z0-9._/@+-]`) any label built from repo or PR data. (`reviewer-core/src/prompt.ts`)
- **2026-12-09 — Changing `INJECTION_GUARD` or the `PromptParts` shape ripples outside the module.** Regenerate `test/__snapshots__/assemble-prompt-all-parts.json` and fix server tests that build `PromptParts` by hand (`server/test/prompt-callers.test.ts`, `prompt-structured.test.ts`); those only fail under the server's `tsc -p tsconfig.test.json`.
- **2026-12-10 — A new one-call feature builds its prompt here, not in the server.** `INJECTION_GUARD` and `safeDocLabel` are not exported; add `src/<feature>/prompt.ts` + `generate.ts` (as `intent/` and `brief/` do) and export those, so `prompt.ts` and its snapshot stay untouched. (`reviewer-core/src/brief/`)
- **2026-12-18 — A `kind` the model sets can switch off the line check.** `groundFindings` accepts `secret_leak`/`phantom`/`hook`/`lethal_trifecta` anywhere in a changed file, and `kind` is in the model's response schema; `reviewPullRequest` now allows only `finding` and `lethal_trifecta` from the model. Keep it an allow-list, so a new scanner kind can't reopen the hole, and do the same on any new path that grounds model output. (`reviewer-core/src/review/run.ts`)

## Tool & Library Notes
<!-- Dependency quirks, with library + version. -->

## Recurring Errors & Fixes
<!-- Exact error message → fix. -->

## Session Notes
<!-- ### YYYY-MM-DD — <task>, then 2–4 lines. -->
### 2026-11-26 — Untrusted fence hardening
`wrapUntrusted` now neutralises any closing-tag spelling (case, whitespace); the server's `taskLine` puts PR title + author inside an `<untrusted source="pr-title">` block, as `INJECTION_GUARD` already claimed.
### 2026-12-09 — SPEC-01 Project Context (engine)
`specs` is now `ProjectContextDoc[]` (`{path,text}`), rendered under `## Project context` as `doc:<path>` untrusted blocks. `INJECTION_GUARD` names project-context documents; `PROJECT_CONTEXT_RULES` (name the doc path in a finding) is added to the system message only when docs exist.
### 2026-12-10 — SPEC-02 PR Brief (engine)
`buildBriefPrompt` fences every fact section with `wrapUntrusted` and lists unavailable inputs in the system message; `generateBrief` is exactly one `completeStructured` call with `schemaName 'PrBriefAnswer'`. `INJECTION_GUARD` unchanged.

## Open Questions
<!-- Unresolved or unverified items. -->
