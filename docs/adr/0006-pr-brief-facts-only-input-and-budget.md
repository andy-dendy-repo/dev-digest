# 0006 — PR Brief model input is computed facts under a token budget, never the diff
**Status:** accepted
**Date:** 2026-12-10

## Context
The PR Brief needs a model to say what a PR does, which risks it carries and where to read first. Sending the diff makes
the call large, slow and costly, and puts hunk text (attacker-controlled) in the prompt. The facts the product already
computes (title, description, linked issue, intent, blast radius, Smart Diff order and line counts, attached project
documents) carry most of the signal. Inputs vary widely in size, so the prompt needs a hard cap and a predictable way to
shrink.

## Decision
- The prompt is built only from computed facts. `BriefPromptInput` has no field for a patch, so hunk text cannot reach it
  (`reviewer-core/src/brief/prompt.ts:4-23`).
- The whole input (system plus user) is capped at 8,000 tokens (`server/src/modules/brief/domain.ts:4`).
- Over budget, `fitToBudget` cuts in a fixed order: project documents (unconditional), linked-issue body, callers, PR
  description, then files from the end of Smart Diff order. The issue body, callers and description are cut only when that
  cut can make the input fit; otherwise later steps do the work (`budget.ts:112-189`).
- Title, issue title, intent, blast summary, changed symbols, the totals line and the rules are never cut. If they alone
  exceed the budget the request fails with `input_too_large` (HTTP 422) before any provider call.
- The model may cite only files of the PR plus blast symbol and caller files; its answer is validated after the call
  (`answer.ts`). The answer schema has no length limits so an over-long answer does not trigger a paid repair retry.
- Cuts are visible: each input is stored with a status (`used`, `truncated`, `missing`, `empty`) and token count.

## Consequences
- Cost and latency are bounded; the brief works on very large PRs (it sees file names and counts, not code).
- The brief cannot reason about code it is not shown, so risks are coarse and rest on file-level facts. This is accepted.
- Cutting documents first protects the facts that describe this PR; the conditional steps avoid cutting something that
  would not help.
- The 8,000-token limit counts with the container tokenizer (cl100k), an approximation for non-OpenAI models.
- A PR whose fixed residue exceeds the budget cannot be briefed.
