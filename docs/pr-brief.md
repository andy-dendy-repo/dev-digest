# PR Brief

How the PR Why + Risk Brief is generated, stored, validated and shown on the Overview tab. Spec:
[SPEC-02](../specs/2026-12-10-pr-brief.md), plan: [../specs/2026-12-10-pr-brief.plan.md](../specs/2026-12-10-pr-brief.plan.md).
Decisions: [0006 facts-only input and budget](adr/0006-pr-brief-facts-only-input-and-budget.md) ·
[0007 cache keyed by PR, SHA inside the JSON](adr/0007-pr-brief-cache-and-staleness.md) ·
[0008 in-flight joins and the abandoned-call guard](adr/0008-pr-brief-inflight-join-and-abandoned-call-guard.md).

A brief answers three questions for a reviewer who opens a PR cold: what it does and why (`summary`), which risks it
carries (`risks`) and where to start reading (`review_focus`). It costs one structured LLM call, made only when the user
clicks Generate or Regenerate. Opening a PR never calls a model.

## Where the code lives

| Piece | Path |
|---|---|
| Use case (cache, in-flight map, failure mapping, log line) | `server/src/modules/brief/service.ts` |
| Routes (`GET`/`POST /pulls/:id/brief`, rate limit) | `server/src/modules/brief/routes.ts` |
| Fact readers and the set of citable files | `server/src/modules/brief/facts.ts` |
| Token budget and cut order | `server/src/modules/brief/budget.ts` |
| Answer validation and caps | `server/src/modules/brief/answer.ts` |
| Constants (budget, timeout, caps) | `server/src/modules/brief/domain.ts` |
| Error reasons and HTTP codes | `server/src/modules/brief/errors.ts` |
| Storage (`pr_brief`, one JSON per PR) | `server/src/modules/brief/repository.ts`, `server/src/db/schema/reviews.ts:105` |
| Prompt and the single LLM call | `reviewer-core/src/brief/prompt.ts`, `reviewer-core/src/brief/generate.ts` |
| Contracts | `server/src/vendor/shared/contracts/brief.ts` (client copy is identical) |
| Client | `client/src/lib/hooks/brief.ts`, `.../pulls/[number]/_components/{PrBriefSection,RiskAreas,ReviewFocusCard,BriefFileRef,OverviewTab}` |
| Demo data | `server/src/db/seed-brief.ts` (a stored brief for PR #482) |

The service depends only on narrow ports (`brief/ports.ts`): the store, the pulls lookup, a detail loader, blast radius,
intent `peek`, enabled agents, project-context `forRun`, settings, `llm`, `countTokens` and `now`. They are wired once per
app in `brief/routes.ts:27-56`, which builds its own `PullsService` and `BlastService` the way `blast/routes.ts` does, so the
in-flight map is per process. The store comes from `container.briefStore` (`server/src/platform/container.ts:205`).

## Flow: from Generate to a stored brief

The diagram shows one `POST /pulls/:id/brief` that starts a generation.

```mermaid
sequenceDiagram
  participant UI as PrBriefSection
  participant R as brief/routes.ts
  participant S as BriefService
  participant F as facts.ts
  participant B as budget.ts
  participant C as reviewer-core generateBrief
  participant V as answer.ts
  participant DB as pr_brief
  UI->>R: POST /pulls/:id/brief
  R->>S: generate(workspaceId, prId)
  S->>S: PR in workspace? join the run in flight, if any
  S->>F: collectFacts (title, body, issue, intent peek, blast, files, docs)
  F-->>S: facts, per-input status, allowedFiles
  S->>S: resolveFeatureModel(risk_brief)
  S->>B: fitToBudget(facts, 8000 tokens)
  B-->>S: messages, per-input status or input_too_large
  S->>C: one structured call, 60 s wait
  C-->>S: PrBriefAnswer, tokens, cost
  S->>V: validateAnswer(answer, allowedFiles)
  V-->>S: capped answer plus dropped counts
  S->>S: re-read head SHA, build PrBriefRecord
  S->>DB: upsert by pr_id
  S-->>UI: status ready, brief
```

Steps, in code order (`service.ts:126-195`):

1. Refuse when a provider call from an earlier timeout is still running for this PR (see [ADR 0008](adr/0008-pr-brief-inflight-join-and-abandoned-call-guard.md)).
2. `collectFacts` reads the inputs (next section), `resolveFeatureModel` picks the model.
3. `fitToBudget` renders the prompt and cuts it to the budget; if it cannot fit, the request fails with `input_too_large`
   before any provider call.
4. `deps.llm(provider)` resolves the provider client; a `ConfigError` becomes `no_provider_key`.
5. `generateBrief` makes one `completeStructured` call with `PrBriefAnswer` as schema (`reviewer-core/src/brief/generate.ts:15`).
6. `validateAnswer` drops and caps; the head SHA is read again from the pull row after the call, because the PR may have
   moved meanwhile (`service.ts:163-165`).
7. The record is parsed with `PrBriefRecord`, upserted on `pr_id` and returned as `ready`.

One `llm_call: risk_brief` log line is written per generation, success or failure: provider, model, tokens, cost, attempts,
duration, per-section tokens, truncated inputs, dropped counts and the failure reason. It carries metadata only, never PR,
issue, document or answer text (`service.ts:103-122`).

## Inputs and their provenance

The model sees computed facts and never a diff patch: `BriefPromptInput` has no field for hunks
(`reviewer-core/src/brief/prompt.ts:4-23`). Each reader catches its own failure and marks the input `missing` with a reason
code, so one failed input does not fail the brief (`facts.ts:36-41`).

| Input (`BriefInputName`) | Comes from | `missing` / `empty` when |
|---|---|---|
| `title`, `description` | PR detail from `PullsService.getDetailWithSource` (GitHub, else the stored snapshot) (`pulls/service.ts:125`) | `empty` when blank |
| `linked_issue` | `detail.linked_issue` | `empty` when none; `missing` with `github_unreachable` when the detail was served from the stored snapshot and has no issue |
| `intent` | `IntentService.peek`, read-only: a `ready` or `stale` stored intent is used; it never starts a derivation (`intent/service.ts:107`) | `missing`: `not_derived`, `deriving`, `derivation_failed`, or `unavailable` when `peek` throws |
| `blast_radius` | `BlastService.forPull` | `missing` with the blast reason (or `no_data`) when degraded; `unavailable` when the call throws |
| `diff_stats` | changed files in [Smart Diff](smart-diff.md) role order, then lines changed, as `path +a -d role`, plus totals | `empty` when there are no files |
| `project_context` | the union of documents attached to every enabled agent, agents A-Z, each path once; see [project-context.md](project-context.md) | `empty` when none; `missing` (`unavailable`) when a resolver fails and nothing was read |

Every untrusted input is wrapped with `wrapUntrusted('source:<id>', ...)` and the system message carries
`INJECTION_GUARD` (`prompt.ts:57-68`). Inputs that could not be read are listed in the system message by code only, with an
instruction not to invent their content (`prompt.ts:60-65`).

`allowedFiles` is the set the model may cite: the changed files, plus blast changed-symbol files and caller files when blast
radius was used (`facts.ts:91-95`).

## Budget and cut order

The whole input (system plus user messages) is capped at 8,000 tokens, counted with the container tokenizer
(`domain.ts:4`, `budget.ts:135-137`). The diagram shows the order in which `fitToBudget` cuts until the input fits.

```mermaid
flowchart TD
  start["render prompt, count tokens"] --> fit{"within 8000?"}
  fit -->|yes| done["send"]
  fit -->|no| d["1. documents: drop the last whole doc, then cut the first doc from its end"]
  d --> i["2. issue body (only if cutting it can make the input fit)"]
  i --> c["3. callers, lowest-ranked group first (only if dropping all callers can fit)"]
  c --> p["4. description (only if cutting it can fit)"]
  p --> f["5. files, from the end of Smart Diff order"]
  f --> big{"still over budget?"}
  big -->|yes| err["input_too_large"]
  big -->|no| done
```

- Documents are cut unconditionally; steps 2, 4 and the callers step 3 are applied only when they can make the input fit,
  otherwise later steps do the work (`budget.ts:112-120`, `157-182`).
- Never cut: title, issue title, intent, blast summary and changed symbols, the file totals line, and the rules. When these
  alone exceed the budget the result is `input_too_large` (`budget.ts:191-193`).
- A cut section ends with `[truncated]`. The stored `inputs[]` marks it `truncated` and keeps its token count; `missing` and
  `empty` inputs keep their fact status with `tokens: 0` (`budget.ts:196-214`, `service.ts:167-174`).
- `spec_paths` lists only the documents that were still sent after the cuts (`service.ts:190`).

## Answer validation

The model's answer is untrusted. The schema has no length or count limits on purpose, so an over-long answer never triggers
a paid repair retry (`contracts/brief.ts:216-225`); limits are applied afterwards by `validateAnswer` (`answer.ts:56-103`).

- A file reference (`path`, `path:N`, `path:N-M`, with 1 <= N <= M) is kept only when its path, after stripping one leading
  `./` or `/`, is in `allowedFiles`. Other references are dropped and counted in `dropped.risk_refs`.
- A risk left with no reference is dropped (`dropped.risks`).
- A review-focus item needs an allowed file and an integer line >= 1, else it is dropped (`dropped.review_focus`).
- Caps: 6 risks, 8 focus items; summary 600 chars, risk title 120, explanation 1,000, focus reason 300. Text is cut at a word
  boundary with an ellipsis (`domain.ts:9-17`). Risks above the cap count toward `dropped.risks`.

The three counters are stored in the record as `dropped`.

## Storage and staleness

One row per PR in `pr_brief(pr_id, json)`, cascade-deleted with the pull request. The JSON is a `PrBriefRecord`: the content
plus `head_sha`, `generated_at`, provider, model, tokens, cost, `inputs`, `spec_paths` and `dropped`. Rationale:
[ADR 0007](adr/0007-pr-brief-cache-and-staleness.md).

`GET /pulls/:id/brief` never calls a model. It parses the stored JSON against the current contract (a row that no longer
parses is logged and treated as none), then answers (`service.ts:55-69`):

```mermaid
stateDiagram-v2
  [*] --> none: no valid stored brief
  none --> generating: POST
  generating --> ready: saved
  generating --> none: failed, nothing stored
  ready --> stale: PR head SHA moves
  stale --> generating: Regenerate
  ready --> generating: Regenerate
```

`generating` is reported while a generation is in flight, with the previous brief (if any) attached. Otherwise the status is
`ready` when `brief.head_sha` equals the stored pull's head SHA, `stale` when it differs, `none` with no brief. A stale brief
stays visible; nothing regenerates it automatically.

## Routes

| Route | Result |
|---|---|
| `GET /pulls/:id/brief` | 200 `PrBriefResponse` (`none`, `generating`, `ready`, `stale`) |
| `POST /pulls/:id/brief` | 200 `ready` with the brief; on failure an error whose `details.reason` is a `BriefFailureReason` |

Both return 404 for a PR outside the caller's workspace. `POST` is limited to 10 new generations a minute; a request that
joins a generation already running for that PR is exempt through the rate-limit `allowList` (`routes.ts:67-79`). The request
is synchronous: it returns when the generation ends (the client polls `GET` every 2 s only to follow a generation started
elsewhere).

## Errors and what the user sees

`BriefGenerationError` carries a fixed reason and HTTP status; its message never contains PR or provider text
(`errors.ts`). The client picks its own text per reason from `client/messages/en/brief.json` (`error.*`), by `details.reason`,
and shows `rateLimited` for HTTP 429 and `internal` for anything unknown (`PrBriefSection/helpers.ts:41-49`).

| `reason` | HTTP | Cause | Text shown |
|---|---|---|---|
| `no_provider_key` | 409 | the `risk_brief` provider has no key | "No provider API key is set. Add one in Settings and try again." (Settings link) |
| `input_too_large` | 422 | facts exceed 8,000 tokens after every cut | "This PR is too large to summarise in one brief." |
| `timeout` | 504 | no answer in 60 s, or a call abandoned earlier is still running | "The brief took too long to generate. Try again." |
| `provider_error` | 502 | any other provider failure | "The model provider returned an error. Try again." |
| `invalid_output` | 502 | `StructuredOutputError` (answer did not match the schema after repair) | "The model returned an answer that could not be used. Try again." |
| `internal` | 500 | anything else | "Something went wrong while generating the brief. Try again." |
| (429) | 429 | more than 10 new generations a minute | "Too many brief requests. Wait a minute and try again." |

A failure leaves any stored brief untouched. With no brief the section shows the message and Retry; with a brief it shows
the message inline in the banner.

## The `risk_brief` model

The model is the feature setting `risk_brief` (Settings, Models, "Risk Brief"), resolved per workspace by
`resolveFeatureModel`: the workspace override, else the registry default, provider `openai` and model `gpt-4.1`
(`server/src/vendor/shared/contracts/platform.ts:60-65`, `server/src/modules/settings/feature-models.ts:46-52`).

For local use: with only an OpenRouter key configured, the default still points at the OpenAI provider, so generation fails
with `no_provider_key` ("No provider API key is set") until the setting points at an OpenRouter model. The key check happens
when the provider client is built (`server/src/platform/container.ts:411-421`).

## UI

All under `client/src/app/repos/[repoId]/pulls/[number]/_components/`.

- **PrBriefSection** (top of Overview): skeleton on first load; "Generate brief" when there is none; a generating state while
  a POST of this PR is pending or the server reports `generating`; a load error with Retry; a failure message with Retry; and,
  once a brief exists, `BriefBanner`. Mounting only reads (`lib/hooks/brief.ts`).
- **BriefBanner**: the summary in the shared `VerdictBanner`, with the latest completed review's verdict and score (summary
  only when there is no review), a refresh button, the cost (or the token split when the cost is unknown), a "Generated
  without: ..." note listing `missing` and `empty` inputs with their reason, and, when stale, "Outdated - this PR has new
  commits since the brief was generated" with a Regenerate button.
- **OverviewTab**: with a brief (or while generating) the Intent card carries **RiskAreas** as its footer next to the Blast
  radius card, and **ReviewFocusCard** sits below; with no brief the plain Intent and Blast radius cards are shown
  (`OverviewTab/helpers.ts`, `OverviewTab.tsx:34-66`).
- **RiskAreas**: severity icon, title, file references and an expandable plain-text explanation.
- **ReviewFocusCard**: `file:line - reason` rows in the model's order.

### Deep link into Files changed

Clicking a reference (`BriefFileRef`) calls `onOpenFile(path, line)`:

1. `useBriefFileOpen` checks the path against the PR's changed files. If it is not there, nothing navigates and the row shows
   "File not in this PR's diff" (`BriefFileRef/useBriefFileOpen.ts`). This can happen for blast caller files, which are citable
   but not changed.
2. Otherwise `usePrDetail` pushes `?tab=diff&file=<path>&line=<n>` (`PrDetailView/helpers.ts:26-39`), so the browser Back button
   returns to Overview.
3. `DiffTab` parses the target (`line` only when a positive integer), opens the group of that file in Smart Diff, outlines the
   card (`FileCard` `focused`) and `useDiffTarget` scrolls to the row whose new-side line number matches, else to the card,
   once per distinct `file:line` (`DiffTab/useDiffTarget.ts`). Only new-side line numbers are matched.
4. A URL target whose file is not in the diff shows the same notice above the list. Switching tabs drops `file` and `line`
   (`tabHref`).

A range reference such as `path:12-18` links to its start line.

## Related

- Attached documents feed the brief: [project-context.md](project-context.md#run-path).
- The intent card and stored intent the brief reads: [intent-layer.md](intent-layer.md).
- Blast radius input: [blast-radius.md](blast-radius.md). File order: [smart-diff.md](smart-diff.md).
- Seeded demo: PR #482 has a stored brief (`seed-brief.ts`); e2e flow `14-pr-brief` covers it without an LLM
  ([e2e/README.md](../e2e/README.md)).
