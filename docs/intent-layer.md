# Intent layer (M3)

How the PR intent is derived, stored, fed to the reviewer and used to filter findings. Spec (goals, non-goals): [../specs/M3-intent-layer.md](../specs/M3-intent-layer.md). Decisions: [adr/0001-scope-filter.md](adr/0001-scope-filter.md), [adr/0002-doc-fetcher-ssrf.md](adr/0002-doc-fetcher-ssrf.md).

## What it is

Before a review, a cheap model turns the PR's stated purpose into `Intent { intent, in_scope, out_of_scope }` plus a `confidence` and a list of sources (`server/src/vendor/shared/contracts/intent.ts`). The intent is shown on the PR page, fenced into every reviewer prompt, and used to drop minor out-of-scope findings. Code in two modules:

- `server/src/modules/intent/` — sources, resolvers, budget, confidence, store, routes (`service.ts`).
- `reviewer-core/src/intent/` and `reviewer-core/src/review/scope.ts` — classifier prompt, `deriveIntent`, scope filter. The engine does no I/O; the server hands it resolved strings.

## Flow

Derivation end to end, from import to the PR page:

```mermaid
flowchart TD
  imp["PR import (pulls getDetail)"] -->|"closingIssuesReferences, best effort"| lr[("pull_requests.linked_refs")]
  page["PR page: GET /pulls/:id/intent"] --> get{"stored row?"}
  get -->|"ready or stale"| ret["return row"]
  get -->|"none"| start["IntentService.start (one in-flight per PR)"]
  start --> src["parseReferences(body) + changedDocRefs(files)"]
  src --> res["resolveReferences"]
  res --> bud["applyBudget (60k chars)"]
  bud --> cls["buildIntentPrompt + deriveIntent (review_intent model)"]
  cls --> conf["finalConfidence = min(code, model)"]
  conf --> up[("pr_intent upsert")]
  start -. "any error" .-> fail[("pr_intent status=failed + reason code")]
```

Resolver chain per source kind:

```mermaid
flowchart LR
  ref["Reference"] --> k{"kind"}
  k -->|"issue / pull"| gi["GitHubClient.getIssue"]
  k -->|"repo_doc / changed_doc"| g1["fetchPullHead + git readFileAt(head sha)"]
  g1 -->|"git unavailable"| gc["GitHubClient.getContent at head sha"]
  k -->|"github_doc"| gc2["GitHubClient.getContent at the URL's ref"]
  k -->|"gist"| gg["GitHubClient.getGist"]
  k -->|"web_doc"| df["DocFetcher.fetchText (SSRF-safe)"]
```

How a review uses it:

```mermaid
sequenceDiagram
  participant X as run-executor
  participant I as IntentService.forReview
  participant E as reviewPullRequest (reviewer-core)
  participant L as LLM
  X->>I: "Resolving PR intent" (once per executeRuns)
  I-->>X: stored / stale / derived / unavailable
  X->>E: input.intent (omitted when unavailable)
  E->>L: prompt with "## PR intent" + INTENT_USAGE_RULES, scope required per finding
  L-->>E: findings with scope in/out
  E->>E: groundFindings, then applyScopeFilter, then score
  E-->>X: review + scopeFiltered
  X->>X: trace stats.scope_filtered, llm_call: review log
```

Details of each step:

- **Import.** `getDetail` stores `linked_refs` from `getClosingIssues`; an error stores `[]` (`server/src/modules/pulls/service.ts`, `server/src/adapters/github/octokit.ts:382`). The body regex fallback in the adapter only matches closing keywords and full URLs.
- **GET starts work.** With no stored row, `GET` starts a background derivation and answers `deriving` (`service.ts:94-104`). The in-flight `Map<prId, Promise>` lives in the single `IntentService` the container owns, so a GET and a review run share one LLM call (`service.ts:90,136-142`).
- **Staleness.** A row whose `head_sha` differs from the PR's head is returned as `stale` and still used by reviews (`service.ts:103,120`). Nothing re-derives it automatically; `POST /pulls/:id/intent` (Re-derive) does.
- **Review pre-work.** `run-executor.ts` `resolveIntent` calls `forReview` once per `executeRuns`, logs the origin to every run's live log, and never fails the run: on error it logs "Intent unavailable" and reviews without intent (`run-executor.ts:376-411`). `forReview` uses a `ready` row (stale included) and otherwise derives inline (`service.ts:112-127`); a `failed` row is retried.
- **Prompt.** `assemblePrompt` renders `## PR intent` right after `## PR description`, inside `wrapUntrusted('pr-intent', …)`, and appends the trusted `INTENT_USAGE_RULES` to the system message only when an intent exists (`reviewer-core/src/prompt.ts:42-61,143,168`). Without intent the request, including its JSON schema, is unchanged; with intent each finding must carry `scope` (`reviewer-core/src/review/run.ts:36-45,200`).
- **PR Brief reads the intent.** `IntentService.peek` (`service.ts:107`) returns a `ready` or `stale` stored intent without starting a derivation; the PR Brief uses it as an input and never derives one. See [pr-brief.md](pr-brief.md#inputs-and-their-provenance).
- **Trace.** `stats.scope_filtered` is written only when an intent was used and read back as `RunSummary.scope_filtered` (`run-executor.ts:314`, `reviews/repository/run.repo.ts`). `specs_read` no longer holds intent refs: since AC-64 it lists only the injected project-context documents (see [project-context.md](project-context.md#trace)).

## Sources and limits

| Source | Kind | Resolved by | Limit |
|---|---|---|---|
| PR title, description, changed files | `title`, `description`, `files` | PR row (`pr_files.patch` reduced to `@@` headers) | description 6000 chars; 100 files x 20 hunk headers |
| Linked issues / PRs (closing refs, URLs) | `issue`, `pull` | `GitHubClient.getIssue` (works for PRs too) | 3 issues, 3000 chars body each |
| Repo doc, `specs/**`, `*.plan.md`, `docs/adr/**` changed in the PR | `repo_doc`, `changed_doc` | git `readFileAt(head sha)`; falls back to `getContent` | 1 MB per file; docs total 5 docs / 24 000 chars |
| Other GitHub file URL | `github_doc` | `getContent` (configured token) | same |
| Gist | `gist` | `getGist` | same |
| Any other http(s) URL (Google Docs via `/export?format=txt`) | `web_doc` | `DocFetcher` | 1 MB, 5 s, 3 redirects |

- Parsing is pure (`references.ts`): markdown links, bare URLs, `specs/` `docs/` `./*.md` paths, `Spec:|Plan:|Design:|RFC:|ADR:` lines and closing keywords are `key` references; images, badges, the PR's own URL, anchors and `mailto:` are dropped. One hop: documents named in an issue body are read, further issues are not (`resolvers.ts:160-194`).
- Over-limit references become `unavailable` with reason `limit: max N …` (`resolvers.ts:47-62,157,200`).
- Total classifier input is capped at 60 000 chars. Cut order: hunk headers, whole files, description, issues, plans (`budget.ts:34-108`). Truncated sources get status `truncated`.
- Every reference ends up exactly once in `sources` (`used`/`truncated`) or in `missing_context` with a fixed reason string; raw provider errors never become reasons (`resolvers.ts:14-18,52-77`). References that were never attempted (unresolvable `Spec:` text, bare paths from another repo's issue) appear only in `missing_context`.
- Seeded demo data holds only issue/doc sources (`server/src/db/seed-intent.ts`).

## Empty description and missing context

- Empty description: the `description` section is not sent, and the classifier is told to phrase `intent` as a hypothesis and lower confidence (`reviewer-core/src/intent/prompt.ts:33-34,42,63`). The UI shows a "title only" note when no readable ticket or plan exists (`IntentCard/helpers.ts:64`).
- Unreadable sources: they are listed in a `source:missing` block with the instruction not to infer or invent their content, and the model is asked to reflect them in `notes` (`prompt.ts:36-38,47-52`). The UI lists them under Missing context.
- Confidence is decided in code from what was read: `high` if an issue or plan was used/truncated, `medium` with at least 80 meaningful chars of description (template boilerplate stripped), else `low`; a `key` reference that is missing forces `low`. The model's own `confidence` can only lower it (`confidence.ts`).
- `sources_used` from the model is intersected with the section ids that were sent, and `in_scope`/`out_of_scope` are sliced to 8 (`reviewer-core/src/intent/derive.ts:34-42`).

## Scope filter

`applyScopeFilter(findings, intent)` runs after `groundFindings` and before the score is computed (`reviewer-core/src/review/scope.ts`, `run.ts:228-243`).

- No intent or `confidence === 'low'`: nothing is filtered.
- `scope` `in` or missing: kept.
- `scope: 'out'` and not serious: dropped.
- Serious (`CRITICAL`, or `security` at `WARNING` or above) and `out`: kept, but duplicates on `(file, category, title)` collapse to the most severe one (first on ties), severity unchanged.
- `filtered` = dropped + collapsed; the engine emits `Scope filter: N out-of-scope finding(s) filtered` without titles. Rationale: [adr/0001-scope-filter.md](adr/0001-scope-filter.md).

## Observability

Two labelled pino logs per review (`llm_call: …`), metadata only:

- `llm_call: intent_classifier` (`service.ts:246-260`): section ids with token counts, provider/model, tokens, cost, `sources` (id + status), `missing_context` (ref without query string/fragment + reason), duration.
- `llm_call: review` (`run-executor.ts:240-253`): tokens, cost, `section_tokens` (now including `intent`, `run-executor.ts:530`), `scope_filtered`.

Never logged: issue/doc/PR bodies, hunk or diff content, API keys. Failure text is whitespace-collapsed, key/token-looking strings are masked and it is capped at 300 chars (`safeLogText`, `service.ts:43-51`). The run's live log gets `Resolving PR intent`, an `Intent: stored|stale|derived …` line and, when relevant, the scope-filter line.

## API

| Route | Result |
|---|---|
| `GET /pulls/:id/intent` | 200 `PrIntentResponse`; starts a derivation when no row exists |
| `POST /pulls/:id/intent` | 202 `deriving` (re-derive, joins one in flight); rate limit 10 per minute |

Both 404 for a PR outside the caller's workspace (`server/src/modules/intent/routes.ts`).

`PrIntentResponse` is a union on `status` (`contracts/intent.ts:89-95`): `ready` and `stale` carry the `PrIntentRecord`; `deriving` and `none` carry `intent: null`; `failed` carries `intent: null` and a `reason`. `GET` never returns `none` in practice (it starts a derivation); the value exists for the client's initial state.

`IntentFailureReason` is a fixed code, stored in `pr_intent.error` and never provider text: `no_provider_key`, `provider_error`, `timeout`, `invalid_output`, `github_unavailable`, `internal`. The mapping is by phase (`service.ts:54-69`): in the classifier call a `ConfigError` is `no_provider_key`, `StructuredOutputError` is `invalid_output`, `LlmTimeoutError` (from `reviewer-core/src/errors.ts`) or the platform `TimeoutError` is `timeout`, anything else `provider_error`; outside the call an `ExternalServiceError` is `github_unavailable`. The classifier uses the `review_intent` feature model (OpenRouter flash-class default, `contracts/platform.ts`), `timeoutMs: 60_000`.

## UI

All under `client/src/app/repos/[repoId]/pulls/[number]/_components/`:

- `IntentCard` (first block on Overview): skeleton while loading/deriving; `none` with a derive button; `failed` with a message per reason (the `no_provider_key` message links to Settings); `stale` banner with Re-derive; `ready` body with intent, in/out of scope, confidence badge, sources (read / truncated / unavailable + reason, linked to the original), Missing context, model and "derived N ago". Polling (2 s) runs only while `deriving`.
- `IntentStrip`: one line (intent text, confidence badge, "details" link to Overview) above the Findings tab, shown for `ready`/`stale`.
- `FindingCard` shows an "Outside PR scope" badge when `scope === 'out'`; `VerdictBanner` shows "N out-of-scope comments filtered" when the run's `scope_filtered` is above 0. Strings: `client/messages/en/prReview.json`.

## Security notes

- **Untrusted everywhere.** Each classifier source goes through `wrapUntrusted('source:<id>', …)`, including the `missing` list; the system message carries `INJECTION_GUARD` (`reviewer-core/src/intent/prompt.ts:62-67`). In the review the intent block is fenced as `pr-intent`. The derived intent is never trusted as authority: it cannot lower a severity or remove a serious finding ([ADR 0001](adr/0001-scope-filter.md)). No keyword filtering is used.
- **DocFetcher SSRF policy.** [ADR 0002](adr/0002-doc-fetcher-ssrf.md).
- **Path validation.** `readFileAt` accepts only a 7-40 hex ref, normalises the path and rejects absolute paths, `..`, NUL and a leading `-`, caps blobs at 1 MB (`server/src/adapters/git/simple-git.ts:23-30,295`). `getContent` validates owner/repo/ref/path before building the URL and caps at 1 MB (`octokit.ts:418-440,466`).
- **Masked tokens.** Logged errors are masked (above); stored errors are codes; logged refs drop query and fragment.
- **Accepted risk: cross-repo reads.** `github_doc`, `gist` and cross-repo issue reads use the single configured GitHub token, so a PR can make the server read any file that token can read in another repo and send it to the classifier. Accepted for M3 (plan "Security review hotspots").
- **Lazy billed call.** GET starts a derivation when no row exists; it is bounded by the stored row and the in-flight dedupe, and GET has no rate limit of its own.
