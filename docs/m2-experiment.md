# M2 experiment — conventions extractor and API Contract Reviewer skills

Runbook and results for the two live checks of [M2-conventions](../specs/M2-conventions.md):
the extractor on a real repo, and the API Contract Reviewer reviewing the same PR
without and with its skills. Run on 2026-11-28 against the local dev stack.

## Setup
- Settings → Feature Models → **Conventions** = `openrouter / deepseek/deepseek-v4-flash`
  (cheap; the registry default `openai/gpt-5.4` needs an OpenAI key).
- Reviewer model for every agent: `openrouter / anthropic/claude-haiku-5.5`.
- Repo: `andy-dendy-repo/dev-digest` (cloned, repo-intel index `full`, 336 files).

## 1. Conventions extractor on dev-digest

**Run.** Skills Lab → Conventions → *Run extraction*: one model call, 12 sampled files
(root configs + `getConventionSamples` top 12), **12 candidates, 0 dropped** by the
grounding check, 38 s. Examples (evidence = real file + lines):

| Rule | Evidence |
|---|---|
| Define foreign key columns as `uuid('…').notNull().references(() => t.id, { onDelete: 'cascade' })` | `server/src/db/schema/core.ts:22-27` |
| Use UPPER_SNAKE_CASE for exported constants in dedicated constants files with JSDoc | `server/src/modules/repo-intel/constants.ts:7-10` |
| Use the shared `now()` helper from `_shared.ts` for `created_at` columns | `server/src/db/schema/core.ts:8-11` |
| Every style object in a `styles.ts` uses `satisfies CSSProperties` (edited by hand) | `client/…/RunTraceDrawer/styles.ts:6-13` |

**Review.** 5 accepted, 2 rejected (`export *` barrels: true for the server schema but banned
by the client lint; a trivial `Content-Type` detail), 1 edited. *Create skill* →
`dev-digest-conventions` (type `convention`, source `extracted`, `evidence_files` = the 3
files of the accepted rules, 626 tokens).

**Re-scan.** A second run kept the 7 accepted and 2 rejected rows and added 9 new pending
ones — 18 candidates, no duplicate rules (an edited rule is matched by its evidence lines).

**Use.** Linked to General Reviewer (agent → Skills tab) and reviewed demo PR #27: the run log
says `Skills: 1 enabled — dev-digest-conventions v1 (626 tok)` and the trace's *Prompt
assembly* shows the *Skills* block with `dev-digest-conventions · v1 · 626 tok`.

## 2. API Contract Reviewer — without vs with skills

**Agent.** Created in the UI (Agents → Add Agent → Create from scratch) with the prompt in
[`agent-prompts/api-contract-reviewer.md`](agent-prompts/api-contract-reviewer.md).
Skills from [`examples/skills/api-contract/`](../examples/skills/api-contract/README.md):
`breaking-change`, `response-schema`, `semver-discipline` created in the UI;
`deprecation-policy` **imported** from `deprecation-policy.zip` (saved disabled → enabled
after the vetting confirmation). All four linked in the agent's Skills tab.

**PR.** Demo PR #26 (`demo/skills-api-contract`): on the public v1 orders API it renames
request fields `customer_id`→`customerId`, `qty`→`quantity`, the response key
`total`→`totalCents` (key **and** unit), the path param `:orderId`→`:id`, and changes
`POST` from `201` to `200`.

**Protocol.** Same agent, same model, same PR; 3 runs with the agent's skills disabled,
3 runs with all four enabled (the first pair from the UI, the rest via `PUT /agents/:id/skills`
+ `POST /pulls/:id/review`).

| | Without skills | With 4 skills |
|---|---|---|
| Verdict | `request_changes` ×3 | `request_changes` ×3 |
| Request-field renames (CRITICAL) | 3/3 | 3/3 |
| `total`→`totalCents` (CRITICAL) | 3/3 | 3/3 |
| `201`→`200` (CRITICAL) | 3/3 | 3/3 |
| **Path param `:orderId`→`:id`** | **0/3** (summary: "does not change the wire URL, so I did not flag it") | **3/3** (WARNING: breaks generated SDKs / named-param clients) |
| No version bump / changelog (WARNING) | 1/3 | 1/3 |
| Fix proposes a new `/v2` path | 1/3 | 3/3 |
| Findings per run (mean) | 3.3 | 4.3 |
| Input tokens / cost per run | 8.3k / $0.0021 | 12.1k / $0.0027 (skills block 2,628 tok) |

**Reading.** The agent's own prompt is already about API contracts, so the three hard breaks
are caught either way. The skills change what is *judged*: the path-param rename is ignored
without them and flagged every time with them (`breaking-change` names it explicitly), and
fixes consistently follow the versioning/deprecation guidance. Cost: +27% per run.
n = 3 per arm on one PR — a smoke test of the effect, not a benchmark.

## Rerun
```sh
./scripts/dev.sh
# Settings → Feature Models → Conventions: a cheap OpenRouter model
# Conventions page → Run extraction → accept/reject → Create skill → link in an agent's Skills tab
# Agents → API Contract Reviewer → Skills: untick all → Run Review on PR #26; tick all → run again
```
