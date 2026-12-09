# M4 — Blast Radius
**Status:** done (pending review)
**Affected modules:** server · client · mcp · docs

## Goal
A reviewer looking at a diff cannot see what else in the repository the change can break. On the
PR page's **Overview** tab a **Blast radius** block answers that question. It shows:
- which symbols are declared in the changed files;
- who imports or calls those symbols, as `file:line` links to GitHub;
- which HTTP endpoints and cron jobs can depend on the changed code.

The same map is available to Claude Code through the `get_blast_radius` tool of `devdigest-mcp`.

The data is **already computed**: `repo-intel` built the index (symbols, resolved references,
`file_rank`, `file_facts`) when the repo was cloned. The feature reads that index through one
facade call, `repoIntel.getBlastRadius(repoId, changedFiles)`, and presents it. It does not
re-parse the repository and makes no LLM call.

## Scope
- In:
  1. **Route `GET /pulls/:id/blast`** → `BlastRadiusResponse` (new `server/src/modules/blast/`).
     - Loads the PR (404 when it is not in the caller's workspace) and its changed files from the
       stored `pr_files` rows. When none are stored yet (the PR was never opened in the UI), the
       route loads the PR detail the same way `GET /pulls/:id` does, then reads the files.
     - Calls `repoIntel.getBlastRadius(repoId, changedFiles)` **once**, plus
       `repoIntel.getIndexState(repoId)` to explain degradation.
     - Maps the facade's flat `BlastResult` into the grouped contract with a pure helper:
       - `callers` grouped by `viaSymbol` → one `downstream` entry per changed symbol that has callers;
       - per group, `endpoints_affected` / `crons_affected` = union of `factsByFile[caller.file]`
         over the group's caller files;
       - a caller whose file is the symbol's declaring file is dropped;
       - groups sorted by their highest caller `rank` (desc), then caller count;
       - `summary` is a deterministic string built from the counts (no model).
     - Passes `degraded` and `reason` through. A `partial` index that the facade serves as
       non-degraded is reported as `degraded: true, reason: 'index_partial'`; a degraded index
       state contributes its `degradedReason`.
     - Logs one structured line `blast.read` (repo, file count, symbol/caller counts, degraded,
       reason, source `index` | `fallback`) so a reviewer can see the index was read, not rebuilt.
  2. **Facade fix.** `MAX_CALLERS_PER_SYMBOL` is applied **per changed symbol** (today the
     persistent path caps the whole caller list at 20).
  3. **Route `GET /pulls/:id/history`** → `PrHistoryResponse` (P3, "Prior PRs touching these
     files"). Up to 5 merged PRs, newest first, that changed any of this PR's files, read from
     GitHub. The current PR is excluded. A GitHub failure returns `history: []` with
     `unavailable_reason` instead of an error.
  4. **Blast radius block (client)** on the Overview tab, under the Intent card:
     - summary row: symbols · callers · endpoints · crons;
     - **Tree** view: each changed symbol is a collapsible row with its caller count; under it
       the callers as `file:line` (opening that line on GitHub in a new tab, pinned to the indexed
       sha), the caller's enclosing function name, then endpoint chips and, separately, cron chips;
     - **Graph** view behind a Tree / Graph toggle: changed symbol → caller functions →
       endpoints / crons, with a legend;
     - **Prior PRs touching these files**: a collapsible block, fetched only when opened;
     - states: loading skeleton; no callers → "N changed symbol(s), no downstream callers found";
       degraded → a separate badge with the reason and a **Resync** button
       (`POST /repos/:id/resync`); load error → message with retry;
     - all labels from `client/messages/en/blast.json`.
  5. **MCP `get_blast_radius`** replaces the lab stub: resolves `{ repo, pr }` to the PR id and
     returns the body of `GET /pulls/:id/blast` as structured content plus a compact text rendering.
     `readOnlyHint: true`. Unknown repo / PR → a helpful `isError` naming the next step.
- Out:
  - Re-indexing, AST parsing or import-graph building on the request path.
  - An LLM-written summary or notes (`PrHistoryItem.notes` is `""`).
  - Transitive (depth > 1) callers: the facade returns one hop. `BFS_DEPTH` is reported in
    `limits`, not applied.
  - Showing the block on the PR Brief card (M5).

## Contracts
`server/src/vendor/shared/contracts/review-api.ts` (synced to `client/src/vendor/shared`). The
existing `BlastRadius` / `PrHistory` in `brief.ts` are reused through `.extend`, so `PrBrief` is
unchanged.

```ts
export const DegradedReason = z.enum(['flag_off', 'index_failed', 'index_partial', 'repo_too_large', 'no_data']);

export const BlastDownstream = DownstreamImpact.extend({
  rank: z.number(),        // highest caller file_rank in the group (0 on the fallback path)
  truncated: z.boolean(),  // the group hit max_callers_per_symbol
});

export const BlastRadiusResponse = BlastRadius.extend({
  downstream: z.array(BlastDownstream),
  degraded: z.boolean(),
  reason: DegradedReason.nullable(),
  indexed_sha: z.string().nullable(),   // sha the caller line numbers belong to
  limits: z.object({ max_callers_per_symbol: z.number().int(), bfs_depth: z.number().int() }),
});

export const PrHistoryResponse = PrHistory.extend({
  unavailable_reason: z.string().nullable(),
});
```

| Route | Response | Notes |
|---|---|---|
| `GET /pulls/:id/blast` | `BlastRadiusResponse` | 404 unknown/foreign PR · 422 non-uuid · no GitHub call when `pr_files` exist · no LLM |
| `GET /pulls/:id/history` | `PrHistoryResponse` | GitHub read; never 5xx on GitHub failure |

`GitHubClient` gains `listMergedPullsTouching(repo, paths, opts)` (Octokit + mock).

MCP output = `{ repo, pr, ...BlastRadiusResponse }`.

## Acceptance criteria

**P1 — blocking**
- [ ] The Overview tab of a PR shows a **Blast radius** block.
- [ ] A summary at the top shows how many symbols changed, how many callers they have, and how
      many endpoints and crons are affected.
- [ ] Under each changed symbol its callers appear as `file:line`, and under them the endpoints
      that depend on that symbol.
- [ ] On a test PR that changes a shared helper (e.g. `server/src/modules/reviews/helpers.ts`) the
      map shows at least two real callers and at least one HTTP endpoint.
- [ ] Clicking `file:line` opens exactly that line on GitHub.
- [ ] With no callers a clear text replaces an empty block; with an incomplete index a separate
      badge with the reason is shown.
- [ ] `devdigest-mcp` has a working `get_blast_radius` that returns the same map as the block.
- [ ] An open PR with an implementation description and a demo video.

**P2**
- [ ] Request logs show the index being read (`blast.read`, `source: index`), not re-parsed.
- [ ] The route response is validated by the `BlastRadiusResponse` contract.
- [ ] The flat-callers → grouped-downstream mapping is unit-tested.
- [ ] No LLM call on the main path.
- [ ] A symbol's declaring file never appears among its callers.
- [ ] Limits (20 callers per symbol, depth 2) come from `repo-intel/constants.ts`, not the component.
- [ ] `degraded` and `reason` reach the UI.
- [ ] `get_blast_radius` follows the lab rules: short "when to call" description, clear argument
      schema, compact response, useful error for an unknown PR, `readOnlyHint: true`.
- [ ] The PR description says which subagent did what.

**P3**
- [ ] Symbols collapse and expand like a tree.
- [ ] A Graph view with a Tree / Graph toggle (`view.tree`, `view.graph`).
- [ ] "Prior PRs touching these files" block backed by GitHub data.
- [ ] Crons shown separately from HTTP endpoints.
- [ ] Symbols sorted by rank.
- [ ] A Resync button next to the incomplete-index badge calls `POST /repos/:id/resync`.
- [ ] UI labels come from `client/messages/en/blast.json`.

## Notes
- Supersedes the `GET /repos/:id/blast-radius?pr=` route sketched in `M4-devdigest-mcp.md`; that
  spec's AC 6 (stub returns `isError`) no longer holds.
- Caller links use `indexed_sha` (the index's `lastIndexedSha`) because the line numbers come from
  the index, not from the PR head; they fall back to the PR head sha.
- The seeded `acme/payments-api` repo has no clone, so its PRs show the degraded `no_data` state —
  that is the demo for the degraded badge.
