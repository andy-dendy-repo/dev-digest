# 0004 — Blast radius: group callers by changed symbol, attribute endpoints through caller files
**Status:** accepted
**Date:** 2026-12-05

## Context
The repo-intel facade returns blast radius as a flat list of caller rows (`file`, `symbol`, `viaSymbol`,
`line`, `rank`) plus, on the index path, `factsByFile` (endpoints and crons per file). The contract
(`BlastRadiusResponse`, `server/src/vendor/shared/contracts/review-api.ts`) is per changed symbol: each
`downstream` group carries its callers, `endpoints_affected` and `crons_affected`. The facade caps callers
per symbol, and the index can list a symbol's declaring file among its own references. See
[blast-radius.md](../blast-radius.md).

## Decision
- **Group by `viaSymbol`** in `groupDownstream` (`server/src/modules/blast/helpers.ts`), one group per
  changed symbol. Callers are ordered by rank desc, file, line; groups by rank, caller count, name.
- **Drop callers in a declaring file.** A caller whose file declares the same-named changed symbol is not
  downstream impact. The check is by symbol name, so a name declared in two changed files drops callers in
  both. Groups left with no callers are omitted.
- **`truncated` uses the raw, pre-drop count:** `raw.length >= max_callers_per_symbol`. The cap is applied by
  the facade (`capPerSymbol`, `repo-intel/blast.ts`) before the drop, so the raw count is the only number
  that shows the cap was hit. Counting after the drop would hide truncation whenever a few rows were dropped.
- **Endpoints and crons go through caller files.** They are the union of `factsByFile` entries for the files
  of the group's kept callers. The facts are per file, not per caller, so the contract can only say "behind
  this symbol's callers". The graph view therefore draws symbol-to-endpoint/cron edges **dashed**
  (`BlastGraph/helpers.ts`, `GraphEdge.dashed`) and caller-to-endpoint edges do not exist.
- **Alternatives rejected:**
  - Return the flat list and group on the client: every consumer (UI, MCP) would re-implement grouping, and
    the summary would not be shared.
  - Count `truncated` after the declaring-file drop: under-reports the cap.
  - Draw solid caller-to-endpoint edges: would claim a precision the data does not have; a file's endpoints
    are not tied to a particular caller symbol.
  - Make the cap global instead of per symbol: one hot symbol would push the other symbols' callers out.

## Consequences
- `truncated` can be `true` when no caller was actually hidden (exactly 20 raw rows) and can stay `true`
  while fewer than 20 callers are shown (some were dropped).
- A caller file with several endpoints attributes all of them to every symbol whose callers live in it.
- Consumers get one shape; `summary`, counts and ordering are the same in the card and in MCP.
- Changing the cap's place (before or after the drop) changes the meaning of `truncated`.
