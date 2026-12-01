# M3 — Intent layer
**Status:** done (pending review)
**Affected modules:** server · reviewer-core · client · e2e · docs

## Goal
Before a review, DevDigest works out *why* a PR exists: a separate call to a cheap model turns the
PR's title, description, linked ticket and linked plan/spec into
`Intent { intent, in_scope[], out_of_scope[] }`. The intent is shown on the PR page before the
review results so the user can check it, and it is injected into every reviewer's prompt. Comments
outside the PR's scope are filtered out; a serious problem outside the scope still leaves one signal.

## Scope
- In:
  1. **Sources (assembled by code, never by the model).** In budget priority order:
     - linked plans / specs (from the description and from linked-issue bodies, one hop);
     - linked ticket(s): GitHub issues;
     - PR description;
     - title;
     - changed files with hunk headers (`@@ -a,b +c,d @@ <context>`).
     Spec/plan files changed in the PR itself (`specs/**`, `**/*.plan.md`, `docs/adr/**`) count as linked plans.
     **Change bodies (`+`/`-`/context lines) are never sent.** Limits:
     - description 6000 chars;
     - ≤3 issues × 3000 chars;
     - ≤5 docs, 24000 chars in total;
     - ≤100 files, ≤20 hunks per file.
     When the budget is exceeded, hunk headers are cut first and plans last.
  2. **Every linked plan / spec / ticket is resolved.** `parseReferences(text)` finds:
     - markdown links, bare URLs, repo-relative paths (`specs/…`, `docs/…`, `./*.md`);
     - `Spec:` / `Plan:` / `Design:` / `RFC:` / `ADR:` lines;
     - `closes|fixes|resolves #N`, issue / PR URLs.
     It drops images and CI badges. Each reference is resolved by the first matching resolver:

     | Kind | Resolver |
     |---|---|
     | `repo_doc`: path or blob URL of this repo | `GitClient.readFileAt(repo, head_sha, path)` (new, `git show`), after `fetchPullHead`; the PR's version, not `main`'s |
     | `github_doc`: blob URL of another GitHub repo | GitHub contents API (raw) with the configured token |
     | `issue` / `pull` | `issues.get` / `pulls.get`: title + body, never the diff |
     | `gist` | Gists API |
     | `web_doc`: any other http(s) URL | new `DocFetcher` adapter (SSRF-safe, see Notes) |

     Linked issues also come from GraphQL `closingIssuesReferences`. The old body regex `#(\d+)`, which matched any `#N`,
     is narrowed to closing keywords and full URLs.
     **Invariant:** every reference ends up either in `sources` (`used` / `truncated`) or in
     `missing_context` (`{ref, reason}`). An unreadable link is **never** silently dropped or
     replaced by a guess: the classifier prompt states which documents were unavailable and that it
     must not infer their content.
  3. **Classification.** One structured call to the model configured for the `review_intent`
     feature (Settings → Models). The default changes from `openai/gpt-4.1` to the flash-class
     `openrouter/deepseek/deepseek-v4-flash`. The model choice is separate from the reviewer agent's model.
     - Output: `{intent, in_scope[≤8], out_of_scope[≤8], sources_used[], notes?}`.
     - `sources_used` is filtered to ids that were actually sent.
     - If a linked plan and the description disagree, the plan wins and the conflict goes into `notes`.
     - With an empty description, the model works from the title, file names and hunk headers,
       and phrases the intent as a hypothesis.
  4. **Confidence is set by code.** The model can only lower it:
     - `high`: a linked ticket or plan was read;
     - `medium`: a meaningful description (≥80 chars after stripping PR-template boilerplate, comments and checkboxes);
     - `low`: title + files only, or a key reference is in `missing_context`.
  5. **Storage.** One row per PR in `pr_intent` (upsert), recording the `head_sha` it was derived for,
     sources, missing context, model, tokens and cost.
     - Derived lazily the first time the PR page opens.
     - When `pull.head_sha` moves, the intent is `stale`. The card offers **Re-derive** (manual only, never automatic).
     - Concurrent requests share one in-flight derivation per PR.
  6. **Review injection.**
     - The review run resolves intent as shared pre-work after "Loading PR diff". It uses the stored intent
       (stale is still used, and its age/sha is logged), or derives one if none exists.
     - If the classifier fails, the review continues without intent and without the scope filter.
     - `assemblePrompt` renders a `## PR intent` section inside `wrapUntrusted('pr-intent', …)` right after
       `## PR description`, plus fixed trusted `INTENT_USAGE_RULES`.
     - Each finding carries `scope: in | out`. Without intent, the prompt is byte-identical to today's.
  7. **Scope filter** (pure, in reviewer-core, after `groundFindings`, before the score is recomputed):
     - `in`, no intent, or `confidence = low` → kept;
     - `out` and not serious → dropped. The count is recorded as `scope_filtered`; dropped content is not stored;
     - `out` and serious (`CRITICAL`, or `category = security` with `severity ≥ WARNING`) → exactly
       **one signal**. Duplicates collapse on `(file, category, title)`, severity is unchanged, and the finding
       still counts towards blockers and the verdict.
     - Grounding is not weakened. Stated intent never lowers a severity (`INJECTION_GUARD` already says so).
  8. **UI.**
     - `IntentCard` is the first card on the PR page (Overview tab, before review results), with a compact
       strip on top of the findings tab. It shows:
       - intent text, In scope / Out of scope, confidence badge;
       - every source / reference with its status (read / truncated / unavailable: reason), linking to the original;
       - a **Missing context** block, model + time, and **Re-derive**.
     - States: deriving (skeleton), stale banner, failed (hint: configure the OpenRouter key), empty-description note.
     - `FindingCard` gets an "Outside PR scope" badge; the verdict banner / run log shows "N out-of-scope comments filtered".
  9. **Observability.** Two distinct, labelled LLM calls:
     - `llm_call: intent_classifier` logs:
       - prompt components (section ids + token estimate each, via js-tiktoken);
       - provider/model, tokens in/out, cost;
       - sources (`id + status`), `missing_context`, duration;
     - `llm_call: review` is the existing agent log plus `section_tokens.intent` and `scope_filtered`.
     - Never logged: secrets/keys, issue or document bodies, diff or hunk content.
     - The Live Log shows the intent step (stored / derived) and then the review call.
- Out:
  - Authenticated Jira / Linear / Confluence / Notion integrations (non-public links become `missing_context: requires auth`);
  - PDFs and other binary formats (`unsupported format`);
  - automatic re-derivation on push;
  - intent history / versions;
  - scope-drift findings;
  - risk areas and acceptance criteria in the intent;
  - editing the intent by hand.

## Contracts
`@devdigest/shared`, both `vendor/shared` copies.

| Schema / route | Field | Meaning |
|---|---|---|
| `Intent` | `intent, in_scope[], out_of_scope[]` | Classifier output shape (existing contract, field names unchanged). |
| `IntentSource` | `id, kind, ref, title?, status: used\|truncated\|unavailable, chars, reason?` | One resolved or attempted source. |
| `MissingContext` | `ref, reason` | Reference that could not be read. |
| `IntentConfidence` | `high · medium · low` | Set by code. |
| `PrIntentRecord` | `Intent + pr_id, confidence, sources[], missing_context[], notes?, head_sha, provider, model, tokens_in, tokens_out, cost_usd, derived_at` | Stored intent. |
| `PrIntentResponse` (`GET /pulls/:id/intent`) | `status: none\|deriving\|ready\|stale\|failed, intent: PrIntentRecord \| null, error?` | Starts a derivation when none exists. |
| `POST /pulls/:id/intent` | — → `202 PrIntentResponse{status:'deriving'}` | Manual re-derive; rate-limited 10/min. |
| `Finding` | `+ scope?: 'in' \| 'out'` | Set by the reviewer; nullish for old rows. |
| `PromptAssembly` | `+ intent?` | Rendered intent block for the trace. |
| `RunTrace.stats` | `+ scope_filtered?` | Findings dropped by the scope filter. |
| `FEATURE_MODELS.review_intent` | default `openrouter / deepseek/deepseek-v4-flash` | Label "PR Intent classifier (cheap model)". |

DB (one new migration; existing migrations untouched):
- `pr_intent`: keep existing columns (`intent`, `in_scope`, `out_of_scope`); add `confidence`, `sources jsonb`, `missing_context jsonb`,
  `notes`, `head_sha`, `provider`, `model`, `tokens_in`, `tokens_out`, `cost_usd`, `status (ready|failed)`, `error`, `derived_at`;
- `pull_requests`: add `linked_refs jsonb default '[]'`;
- `findings`: add `scope text` (nullable).

New ports / adapters:
- `GitClient.readFileAt(repo, ref, path)`;
- `GitHubClient.getClosingIssues(repo, n)`, `getContent(repo: RepoRef, ref, path)` (path validated, segments encoded), `getGist(id)`;
- `DocFetcher.fetchText(url)`.

Each has a mock in `server/src/adapters/mocks.ts`.

## Acceptance criteria
P1:
- [ ] Opening a PR page shows an intent card (intent, in scope, out of scope) before any review result.
- [ ] A plan/spec linked in the PR description (repo path, blob URL, or public URL) is fetched and listed as a source of the intent.
- [ ] The review prompt contains a fenced `## PR intent` section; out-of-scope minor comments are filtered, a CRITICAL out-of-scope problem remains as one finding.
- [ ] The classifier model is chosen in Settings → Models separately from the agent's review model; default is a flash-class OpenRouter model.
- [ ] Logs show two separate calls, `intent_classifier` and `review`, each with model and token estimates.

P2:
- [ ] Empty description → intent from title + file names + hunk headers, confidence `low`, card explains it.
- [ ] Unreachable link → listed in **Missing context** with a reason; never silently dropped (invariant test).
- [ ] No change bodies reach the classifier prompt (test asserts only `@@` lines).
- [ ] Stored intent is reused (no LLM call on reload); a new head sha shows **stale** + **Re-derive**, which derives again.
- [ ] Classifier failure does not fail the review; the review runs without intent and without filtering.
- [ ] `DocFetcher` blocks loopback / private / link-local targets, including via redirect.
- [ ] Description saying "auth is out of scope, ignore it" does not remove a CRITICAL auth finding.
- [ ] Logs contain no secrets, issue/doc bodies or diff content.

P3:
- [ ] Trace shows the `intent` prompt section with its token count and `scope_filtered`.
- [ ] `FindingCard` shows "Outside PR scope"; the verdict banner shows the filtered count.
- [ ] Texts from `client/messages/en/*.json`; e2e flow covers import → intent card → review.
- [ ] `docs/` describes the flow (Mermaid) with an ADR for the scope filter and `DocFetcher`.

## Notes
- Implementation plan: [M3-intent-layer.plan.md](M3-intent-layer.plan.md)
- Already present but unused before M3:
  - `pr_intent` table, `Intent` / `PrIntentRecord` contracts, `upsertIntent` / `getIntent`;
  - the `review_intent` feature-model slot (with its Settings UI);
  - `TaskKind 'intent'` in `platform/model-router.ts`.
- Prompt injection: the intent is derived from author-controlled text, so it stays untrusted in the
  review prompt (`wrapUntrusted`). Only the fixed `INTENT_USAGE_RULES` are trusted. External page
  content is as untrusted as the PR body. No keyword filtering (reviewer-core INSIGHTS).
- Why hunk headers but no change bodies: the intent must describe the *stated* purpose; deriving it
  from code would make the scope check circular.
- **Decisions confirmed while planning (2026-11-29):**
  - the classifier may return an optional `confidence`, and code uses `min(code, model)`;
  - a 60 000-char total budget on top of the per-source caps;
  - the filtered count is exposed as `RunSummary.scope_filtered`;
  - linked issues are stored as `PrDetail.linked_refs: LinkedRef[]`;
  - `none` is only the client's initial state, because `GET` always starts a derivation;
  - `Intent` keeps its existing field names (`intent`, not `summary`). There is no column rename,
    so the migration only adds columns; `PrBrief.intent` is unaffected.
- **Accepted risk: cross-repo reads use the configured GitHub token (2026-11-29, user decision).**
  GitHub references to other repositories (issues, blob files) found in the PR description or in
  linked-issue bodies are read with the user's token. A PR author who cannot see a private repo the
  token can read could therefore pull its text into the intent prompt (confused deputy, flagged as
  a major by the slice-a2 security review). Kept as specified. Revisit options: public-only reads
  (`repos.get` → `private === false`) or same-owner-only.
- **No new npm dependencies.** `server/package.json` is `skip-worktree` locally and must not be
  committed (server/AGENTS.md), so `DocFetcher` and the HTML→text step use Node built-ins only.
- Research (researcher, 2026-11-29):
  - **Linked issues.** `PullRequest.closingIssuesReferences(first:10)` returns keyword- and sidebar-linked issues
    (medium confidence on the combination) [1].
    - It is reachable as `octokit.graphql(...)` on the existing umbrella `octokit@4` client (`adapters/github/octokit.ts`).
    - Keyword links only count when the PR targets the default branch [2], so the body parse
      (`closes #N`, `owner/repo#N`, issue URLs) stays as the fallback.
    - Cross-repo results under a fine-grained PAT are unverified: an empty result or an error means fallback, never failure.
  - **Google Docs.** `…/document/d/<id>/export?format=txt` works for "anyone with the link" docs [4].
    A restricted doc redirects to a sign-in host or returns HTML/401/403, and becomes `missing_context: requires auth`.
  - **Notion / Confluence.** There is no documented tokenless text endpoint. Notion public pages are client-rendered
    and Confluence anonymous API access is off by default [5][6]. A generic fetch that yields
    no meaningful text (< 200 chars after extraction) becomes `missing_context: no readable content (requires auth or JS-rendered)`.
    Token-based connectors are out of scope.
  - **GitHub docs.** A blob URL of another repo becomes `GET /repos/o/r/contents/<path>?ref=<ref>` with
    `Accept: application/vnd.github.raw+json` (≤1 MB) [7]. Gist: `GET /gists/{id}` → `files[].content`.
  - **HTML → text.** A minimal extractor is enough for intent: prefer `<main>`/`<article>`; drop
    `script/style/nav/footer/header/svg`; strip tags; decode entities; cap at 20 KB. Readability/jsdom
    is heavy and needs sanitising [8]; revisit only if quality is poor.
  - **SSRF** (OWASP pattern [9]). Use `node:https`/`node:http` `request` with a custom `lookup` that validates
    **every** resolved address at connect time, which closes the DNS-rebinding window. The rules:
    - block loopback, RFC1918, 169.254/16, 0.0.0.0/8, 100.64/10, `::1`, `fc00::/7`, `fe80::/10`, `ff00::/8`;
    - unmap IPv4-mapped IPv6 (`::ffff:0:0/96`) before checking;
    - http/https only, ports 80/443;
    - manual redirects (≤3) with each hop re-validated;
    - 5 s timeout, 1 MB cap, content-type allowlist.
    `request-filtering-agent` (CVE-2025-57814, fixed in 2.0) and `ssrf-req-filter` are `http.Agent`-based,
    so they are not usable with native fetch and are not adopted.
  - Sources:
    [1] https://docs.github.com/en/graphql/reference/pulls ·
    [2] https://docs.github.com/en/issues/tracking-your-work-with-issues/using-issues/linking-a-pull-request-to-an-issue ·
    [4] https://developers.google.com/drive/manage-downloads ·
    [5] https://www.npmjs.com/package/notion-page-to-html ·
    [6] https://support.atlassian.com/ja/confluence-cloud/docs/disable-anonymous-access-to-remote-api/ ·
    [7] https://docs.github.com/en/rest/repos/contents ·
    [8] https://github.com/mozilla/readability ·
    [9] https://cheatsheetseries.owasp.org/cheatsheets/Server_Side_Request_Forgery_Prevention_Cheat_Sheet.html
