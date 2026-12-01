# Smart Diff (M3)

How the Files changed tab groups a PR's files by role and puts the latest review findings next to the code. Spec (goals, non-goals): [../specs/M3-smart-diff.md](../specs/M3-smart-diff.md). Decision: [adr/0003-smart-diff-rule-order.md](adr/0003-smart-diff-rule-order.md).

## What it is

`GET /pulls/:id/smart-diff` returns the PR's changed files split into five role groups (`core`, `tests`, `wiring`, `docs`, `boilerplate`), each file carrying the lines that have findings. The client renders the groups in that order, folds the low-signal ones, shows the findings inline and keeps an "Original" order for the flat list. Contract: `SmartDiff` in `server/src/vendor/shared/contracts/brief.ts:80-113`. Code:

- `server/src/modules/smart-diff/` — `constants.ts` (rules), `classify.ts` (glob matcher), `helpers.ts` (grouping, latest review per agent), `service.ts`, `routes.ts`.
- `client/src/lib/hooks/smart-diff.ts` and `client/src/app/repos/[repoId]/pulls/[number]/_components/DiffTab/` — data flow and layout.
- `client/src/components/diff-viewer/` and `client/src/components/finding-card/` — inline rendering.

Not provided: `pseudocode_summary` per file and `split_suggestion.proposed_splits`. The contract has the fields; the server always sends `too_big: false`, an empty `proposed_splits` and no summary (`helpers.ts:46-50`).

## Classifier

`classifyFile(path)` is pure: path in, role out (`classify.ts:40`). The first rule that matches wins; no match means `core` (`CLASSIFY_RULES`, `constants.ts:20-67`).

Match order, which is not the display order ([ADR 0003](adr/0003-smart-diff-rule-order.md)):

```mermaid
flowchart LR
  p["changed file path"] --> b{"boilerplate globs"}
  b -->|"match"| rb["boilerplate"]
  b -->|"no"| t{"tests globs"}
  t -->|"match"| rt["tests"]
  t -->|"no"| w{"wiring globs"}
  w -->|"match"| rw["wiring"]
  w -->|"no"| d{"docs globs"}
  d -->|"match"| rd["docs"]
  d -->|"no"| rc["core (fallback)"]
```

Display order of the groups is `core`, `tests`, `wiring`, `docs`, `boilerplate` (`SMART_DIFF_ROLE_ORDER`, `constants.ts:4-10`). Every group is always present in the response, possibly empty (`helpers.ts:34`).

Glob semantics (`classify.ts:15-32`):

- A pattern without `/` matches the **basename** at any depth (`*.lock`, `index.ts`, `*.config.*`, `README*`).
- A pattern with `/` is **anchored at the repo root**; `**` is zero or more whole segments, `*` never crosses a `/`. So `docs/**` and `e2e/**` match only at the root, and `.github/**`, `.claude/**` likewise.
- `**/dist/**`, `**/build/**`, `**/__snapshots__/**`, `**/test/**`, `**/tests/**`, `**/__tests__/**` match at any depth (the leading `**/` allows zero segments).
- Globs compile to linear regexes with no nested quantifiers.

| Role | Globs, in rule order |
|---|---|
| `boilerplate` | `*.lock`, `pnpm-lock.yaml`, `package-lock.json`, `yarn.lock`, `**/dist/**`, `**/build/**`, `**/__snapshots__/**`, `*.snap`, `*.generated.*`, `*.min.js` |
| `tests` | `**/*.test.ts`, `**/*.test.tsx`, `**/*.it.test.ts`, `**/*.spec.ts`, `**/test/**`, `**/tests/**`, `**/__tests__/**`, `e2e/**` |
| `wiring` | `index.ts`, `index.js`, `*.config.*`, `tsconfig*.json`, `.eslintrc*`, `.env*`, `docker-compose*.yml`, `.github/**`, `.claude/**` |
| `docs` | `**/*.md`, `docs/**`, `README*`, `CHANGELOG*`, `LICENSE` |
| `core` | everything else |

## Findings per file

Each file's `finding_lines` is the sorted, de-duplicated `start_line` list of the findings on that path (`helpers.ts:27-43`). The findings are the **latest `review`-kind review of each agent** (`latestFindingsPerAgent`, `helpers.ts:11-20`):

- Reviews of other kinds are ignored; `agent_id: null` is one bucket.
- "Newest" compares `Date.parse(created_at)`; ties keep the first review; the result does not depend on input order.
- Dismissed and accepted findings stay, so a counter does not change when a user acts on a finding.

The client mirrors this in `DiffTab/helpers.ts` (`latestFindingsPerAgent`) so the inline cards and the server's counters come from the same selection. It also compares `Date.parse` values, like the server (the client fix round that aligned it landed with this feature).

## Route

| Route | Result |
|---|---|
| `GET /pulls/:id/smart-diff` | 200 `SmartDiffResponse` |

- Reads stored rows only: `pullsRepo.findPull`, `storedDetail`, `reviewRepo.reviewsForPull` (`service.ts:10-18`). No LLM call and no GitHub call.
- Workspace-scoped: a PR outside the caller's workspace is 404 `Pull request not found` (`service.ts:11-12`). A non-UUID `:id` fails params validation with 422 (`_shared/schemas.ts:11`, `platform/errors.ts:27`).
- Registered in `server/src/modules/index.ts`; the service is built in `routes.ts:18` from the container's repos.

## Client data flow

Request and refresh flow on the Files changed tab:

```mermaid
sequenceDiagram
  participant D as DiffTab
  participant S as useSmartDiff
  participant R as usePrReviews (reviews prop)
  participant A as API GET /pulls/:id/smart-diff
  participant P as usePrDetail.onRunDone
  D->>S: useSmartDiff(prId)
  S->>A: fetch (stored rows, no LLM)
  A-->>S: groups + finding_lines
  R-->>D: reviews of the PR
  D->>D: latestFindingsPerAgent, findingsByPath (inline cards)
  D->>D: flaggedPaths, groupFilesByRole (counters, dots)
  Note over P: a review run finishes
  P->>S: invalidate smartDiffKeys.byPr(prId)
  P->>R: refetch reviews
```

- **Two sources, one selection.** Counters and the "Has findings" dot come from the server's `finding_lines` (`flaggedPaths`, `DiffTab/helpers.ts:37`). The inline `FindingCard`s come from the PR's reviews (`usePrReviews`, passed in as `reviews`) through `useDiffFindings`, which hands the viewer a `DiffFindingApi` (`byPath`, `flagged`, `show`, `onAction`, `fileHref`; `diff-viewer/findings.ts:9`).
- **Query key.** `smartDiffKeys` has its own root (`["smart-diff", prId]`), so a PR refresh does not refetch it (`hooks/smart-diff.ts:9`). `usePrDetail.onRunDone` invalidates it together with the run history, intent and reviews when runs settle, done or failed (`usePrDetail.ts:64-70`).
- **Order.** `OrderToggle` switches Smart (default) and Original. Smart renders `groupFilesByRole`: server group order, empty groups dropped, PR-detail file order inside a group, a path the server did not list falls into `core`. Original renders one flat `DiffViewer` in PR order (`DiffTab.tsx:65,91-107`). While the smart-diff is not loaded, `groupFilesByRole` returns `null` and the flat list shows.
- **Folding.** `docs` and `boilerplate` groups start collapsed (`COLLAPSED_BY_DEFAULT`, `DiffTab/constants.ts:17`). The sticky group header (`SmartDiffGroup`) toggles on a click anywhere; the chevron button is the keyboard control.
- **Counters.** The header shows the file count (pluralised, "1 file") and, once a review exists, a `● N` counter of files in the group with findings. After a review, a group with no flagged files shows a muted `● 0`. Before any review the counter is hidden and a "No review yet" note shows (`hasReview`).
- **Dots and lines.** `FileCard` shows a dot on files in `flagged`; `CodeLine` shows a severity label for the most severe finding on the line (`mostSevere`).
- **Inline findings.** A finding is matched to a rendered new-side line with key `RIGHT:<start_line>` (`findings.ts:23-34`). The card is the shared `FindingCard` (`components/finding-card/`), with accept/dismiss through `useFindingAction`.
- **Out-of-patch block.** Findings whose line is not in the file's patch are not dropped: `OutsidePatchFindings` lists them at the bottom of the file card (`FileCard.tsx:63-70,118`).
- **Shared comment toggle.** GitHub review comments and findings share one "Show/Hide comments (N)" button, N = comments + findings. By default they are shown when there are findings; a click, or posting a comment, pins the choice (`DiffTab.tsx:33-39,75-84`). Findings and threads both read the same `showComments` value.
