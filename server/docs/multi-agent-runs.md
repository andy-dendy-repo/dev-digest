# Multi-agent runs (server)

**Explanation.** How one review request fans out to several agents, and how the results are read back.
Code: `server/src/modules/reviews/`. Client side: [../../client/docs/multi-agent-review.md](../../client/docs/multi-agent-review.md).
Decision record: [adr/0001-multi-agent-parent-status-and-nullable-link.md](adr/0001-multi-agent-parent-status-and-nullable-link.md).

## Request: which agents run

`POST /pulls/:id/review` takes `RunRequest` (`agentId`, `agentIds` 1–20, `all`) —
`server/src/vendor/shared/contracts/platform.ts:267`. `ReviewService.resolveTargets` applies a fixed
precedence (`server/src/modules/reviews/service.ts:41`):

1. `all: true` → every enabled agent of the workspace.
2. `agentIds` → de-duplicated; one unknown id is a 404 before anything is created.
3. `agentId` → that agent (404 if unknown).
4. None of the three → `invalid_run_request`, HTTP 400.

Schema violations (empty `agentIds`, more than 20 ids) are rejected by validation with 422.
The route is rate-limited to 10 calls a minute (`routes.ts:85`).

## Parent creation and background execution

`runReview` (`service.ts:115`) loads the PR and repo, then:

- **2 or more targets** → inserts one `multi_agent_runs` row (`createMultiAgentRun`,
  `repository/multi-agent.repo.ts:17`) and stamps its id on every child `agent_runs` row.
  **1 target** (also `agentIds` that collapse to one, or `all` with one enabled agent) stays a plain run;
  `multi_agent_run_id` is `null`.
- Creates every child run row up front, so the response already holds the run ids.
- Starts `executor.executeRuns` without awaiting it and returns `{ pr_id, runs, reviews: [], multi_agent_run_id }`.

```mermaid
sequenceDiagram
  participant C as Client
  participant R as routes.ts
  participant S as ReviewService
  participant DB as Postgres
  participant X as ReviewRunExecutor
  C->>R: POST /pulls/:id/review {agentIds}
  R->>S: resolveTargets, runReview
  S->>DB: insert multi_agent_runs (targets >= 2)
  S->>DB: insert one agent_runs row per agent
  S-->>X: executeRuns (not awaited)
  S-->>C: runs + multi_agent_run_id
  X->>X: load diff and intent once
  par one job per agent
    X->>DB: run agent, persist review
  end
```

### Executor

`ReviewRunExecutor.executeRuns` (`run-executor.ts:48`) loads the diff and the PR intent once and shares them.
A pre-work failure (diff load error, empty diff) marks every queued run `failed` (`failAll`). Then it runs
`Promise.allSettled` over one `runJob` per agent (`run-executor.ts:113`): all agents start at once, and
`runJob` catches and logs its agent's error, so one failure never stops the others. `runOneAgent` persists
that run's failed or cancelled state. Measured on PR #59 (OpenRouter, deepseek-v4-flash): one agent took
56.7 s wall clock, three agents 54.8 s (sum of agent durations 88.4 s, cost 2.96x); an agent with a broken
model failed in 0.4 s while the other two finished.

## Reads

| Route | Returns | Code |
|---|---|---|
| `GET /multi-agent-runs` | the 10 newest parents of the workspace (`MultiAgentRunSummary[]`) | `multi-agent.ts:77` |
| `GET /multi-agent-runs/:id` | `MultiAgentRun`: summary + `columns` + `groups`; 404 if not in workspace | `multi-agent.ts:86` |
| `GET /run-estimates` | per-agent `AgentEstimate[]` | `multi-agent.ts:98` |

**Derived status and totals** (`summarize`, `multi-agent.ts:56`): there is no stored parent status. It is
`running` while any child runs, otherwise `done`. `failed_count` counts failed children (a null or unknown
status counts as failed). `total_duration_ms` is the longest finished child (children run in parallel),
`total_cost_usd` the sum of known costs; both are `null` when nothing is known.

**Columns:** one per child run, ordered by agent name A–Z, deleted agents (no name) last
(`multi-agent.ts:25`).

### Grouping and disagreement rule

`groupFindings` (`grouping.ts:58`) is pure, with no model call. It only looks at `done` columns.

- Two findings match when they are in the same file, their line ranges overlap or touch (gap of 0 lines),
  and they share a category **or** their titles have a token Jaccard of at least 0.5 (`grouping.ts:33`).
- A group is a connected component of that relation (union-find), so a finding joins when it matches any member.
- Each group has one `take` per column: the agent's most severe finding in the group (severity plus a note
  of up to 120 characters), `did_not_flag` for a finished agent with no member, `no_result` for a column that
  is not `done` (`grouping.ts:107`).
- **`conflict`** is true when any agent `did_not_flag`, or the flagging agents' severities differ
  (`grouping.ts:124`). A `no_result` column alone does not make a conflict.
- Order: conflicts first, then the most severe member, then file, line and id (`grouping.ts:92`).

### Estimates

`runEstimates` (`repository/multi-agent.repo.ts:118`) returns, for every agent of the workspace, the run
count and the average duration and cost over its last 20 `done` runs on any PR (`ESTIMATE_WINDOW`).
Agents with no finished run appear with count 0 and null averages; NULL durations and costs are skipped by `avg`.

## Capture endpoints

Both are idempotent per finding and make no model call (`finding-capture.ts`); a finding of another workspace
is a 404.

| Route | Effect | Repeat call | Errors |
|---|---|---|---|
| `POST /findings/:id/learn` | stores a learning (`title` + `rationale`) with a `multi-agent-review` source | `created: false` and the stored id | 404 |
| `POST /findings/:id/eval-case` | stores an agent eval case from the finding's diff hunk | `created: false` and the stored id | 404; 422 `agent_missing` (agent deleted); 422 `diff_unavailable` (diff or hunk not loadable) |

Check order for eval cases: workspace, existing record, agent, diff, hunk. The hunk comes from
`diff-hunk.ts`.

## Left out

Per-agent live logs and trace come from the existing `/runs/:id/events` and `/runs/:id/trace` routes; they are
not multi-agent specific.
