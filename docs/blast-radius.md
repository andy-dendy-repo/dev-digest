# Blast radius (M4)

How the Overview tab answers "what else can this PR break?" and "who touched these files before?".
Explanation page: for routes and contracts see the code links below; the grouping decision is in
[ADR 0004](adr/0004-blast-radius-grouping.md).

## What it does

For a stored pull request the server lists the symbols declared in the changed files, the callers of each
symbol outside its own file, and the HTTP endpoints and cron jobs those callers sit behind. A second,
independent route lists earlier merged PRs that touched the same files ("Prior PRs").

Neither route calls an LLM. Blast radius does not parse the repository either: it reads the repo-intel
index that the indexer built when the repo was cloned (`server/src/modules/repos/service.ts:36` enqueues
it; see [repo-intel README](../server/src/modules/repo-intel/README.md)). Reads are cheap and deterministic.

## Flow

Request path of the two routes (modules named as in the code):

```mermaid
sequenceDiagram
    participant UI as BlastRadiusCard (client)
    participant R as blast/routes.ts
    participant B as BlastService
    participant H as PrHistoryService
    participant RI as repoIntel facade
    participant GH as Octokit adapter

    UI->>R: GET /pulls/:id/blast
    R->>B: forPull(workspaceId, prId)
    B->>RI: getBlastRadius(repoId, changed paths)
    B->>RI: getIndexState(repoId)
    RI-->>B: BlastResult + IndexState
    B->>B: toBlastResponse (group, rank, summary, degradation)
    B-->>UI: BlastRadiusResponse (log blast.read)

    UI->>R: GET /pulls/:id/history (when "Prior PRs" is opened)
    R->>H: forPull(workspaceId, prId)
    H->>H: historyPaths (modified files first)
    H->>GH: listMergedPullsTouching(paths, excludeNumber, limit, before)
    GH-->>H: merged PRs with filesOverlap
    H-->>UI: PrHistoryResponse (or history [] + unavailable_reason)
```

## Server

Module: `server/src/modules/blast/` (registered in `server/src/modules/index.ts`).

- **Routes** (`routes.ts`): `GET /pulls/:id/blast` returns `BlastRadiusResponse`; `GET /pulls/:id/history`
  returns `PrHistoryResponse`. Both look the PR up by workspace and answer 404 otherwise. If the PR's files
  were never stored, they are loaded through `PullsService.getDetail`, which persists `pr_files`.
- **Facade** (`service.ts`): `BlastService.forPull` takes the unique changed paths and calls
  `getBlastRadius` and `getIndexState` in parallel, then maps with `toBlastResponse`.
- **Mapper** (`helpers.ts`):
  - callers are grouped by `viaSymbol`, one group per changed symbol (`groupDownstream`);
  - callers in a file that declares the symbol are dropped;
  - callers are ordered by rank (desc), then file, then line, and de-duplicated by `file:line:symbol`;
  - endpoints and crons come from `factsByFile` of the caller files in the group, sorted;
  - a group's `rank` is the highest caller rank; groups are ordered by rank, then caller count, then name;
  - groups with no remaining callers are omitted (the card lists those symbols as "no callers");
  - `summary` is a deterministic line: "N changed symbols · N callers · N endpoints · N crons" (`blastSummary`);
  - `truncated` is `true` when the group's raw caller count reached `max_callers_per_symbol` (see the ADR).
- **Caller links** are pinned to `indexed_sha` (`state.lastIndexedSha`): caller line numbers belong to the
  indexed commit, not the PR head. The client builds the GitHub link from `indexed_sha`, falling back to the
  PR head only when it is null (`BlastRadiusCard/helpers.ts`, `linkSha`).
- **Log line:** each blast read logs `event: 'blast.read'` with `repoId`, `files`, `symbols`, `callers`,
  `endpoints`, `crons`, `degraded`, `reason` and `source` (`index` or `fallback`) (`service.ts`).

### Limits

From `server/src/modules/repo-intel/constants.ts`: `MAX_CALLERS_PER_SYMBOL = 20` and `BFS_DEPTH = 2`.
The cap is applied **per changed symbol** inside the facade (`capPerSymbol` in
`server/src/modules/repo-intel/blast.ts`), so one hot symbol cannot push out the callers of the others. Both
values are reported in the response as `limits`. `BFS_DEPTH` is reported but blast itself is one hop:
callers are direct references whose declaration resolved to a changed file (`getResolvedCallers`).
Ambiguous references are not asserted as callers (precision over recall).

### Degradation

`resolveDegradation` (`helpers.ts`) sets `degraded` and `reason` (`DegradedReason`,
`server/src/vendor/shared/contracts/review-api.ts`). Order matters:

| Condition | `degraded` | `reason` |
|---|---|---|
| `REPO_INTEL_ENABLED` is off | true | `flag_off` (wins over everything) |
| Facade fell back to the ripgrep pass (`result.degraded`) | true | the index state's `degradedReason`, else the result's reason, else `no_data` (other values: `index_failed`, `repo_too_large`) |
| Index status is `partial` | true | `index_partial` (the map is still served from the index) |
| Otherwise | false | `null` |

The fallback (`BlastRadiusQuery.getBlastRadius`) runs when the index is absent or not `full` / `partial`.
It greps the clone, gives every caller `rank: 0` and re-reads caller files for endpoints, so ranks and
`factsByFile` are only present on the index path.

## Prior PRs

`PrHistoryService` (`history.ts`) reads GitHub live; it never throws on GitHub trouble.

1. **Pick paths** (`historyPaths`): files with `deletions > 0` come first (they existed before the PR),
   then pure additions (likely new files, with no history), each group by churn desc. This differs from a
   plain churn sort: the adapter queries only the first 5 paths (`HISTORY_MAX_PATHS`,
   `server/src/adapters/github/octokit.ts`), and large new files would otherwise use those slots.
2. **List commits** per path (10 each, `HISTORY_COMMITS_PER_PATH`), with `until` set to the viewed PR's
   `opened_at` (`before`). Distinct shas are capped at 15 (`HISTORY_MAX_SHAS`).
3. **Map shas to PRs** with `listPullRequestsAssociatedWithCommit`. Unmerged PRs, the viewed PR
   (`excludeNumber`) and PRs merged at or after `before` are dropped.
4. **Sort and cut:** newest `mergedAt` first, then at most `PRIOR_PRS_LIMIT = 5`
   (`server/src/modules/blast/constants.ts`). `files_overlap` lists the queried paths found in each PR.

Why only history before `opened_at` counts: without it, on an already merged PR the PR's own commits are the
newest ones of every file, fill the 15-sha cap, and are then excluded as the viewed PR, leaving nothing
(`ListMergedPullsOptions.before`, `server/src/vendor/shared/adapters.ts`). If `opened_at` is unknown no
bound is applied.

Failures: a `ConfigError` (no GitHub token) gives `history: []` with `unavailable_reason: 'github_unavailable'`;
any other error is logged and gives `'github_error'`. `notes` is always an empty string.

## Client

`BlastRadiusCard` (`client/src/app/repos/[repoId]/pulls/[number]/_components/BlastRadiusCard/`) is rendered
by `OverviewTab`. Data comes from `usePrBlast` and `usePrHistory` (`client/src/lib/hooks/blast.ts`).

- Summary row with the four counts, and a Tree / Graph toggle (shown when there are groups).
- **Tree** (`BlastTree`): per symbol, callers as GitHub links at `indexed_sha`, with endpoints and crons.
- **Graph** (`BlastGraph`, layout in `BlastGraph/helpers.ts`): symbols, callers, endpoints/crons in three
  columns. Symbol-to-endpoint/cron edges are dashed.
- **DegradedNotice**: shown when `degraded`; message by `reason`, plus **Resync** (`useResyncRepoIntel`),
  which after starting offers a refresh of the blast query.
- **Prior PRs** (`PriorPrs`): collapsed by default; `/history` is requested only once it is opened, and
  is cached 5 minutes. Unavailable reasons map to messages; unknown ones map to a generic one.

## MCP

`get_blast_radius` (`mcp/src/tools/get-blast-radius.ts`) resolves `owner/name` and PR number to the PR id and
calls `GET /pulls/:id/blast` through `ApiClient.blastForPull`. It returns the response as structured content
plus a text rendering (`renderBlastRadius`, `mcp/src/format.ts`) that shows `INCOMPLETE (<reason>)` when
degraded and "top N shown" for truncated groups. The text carries the untrusted-content notice.
