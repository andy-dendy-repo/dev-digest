# 0001 — Multi-agent parent: derived status, nullable child link
**Status:** accepted
**Date:** 2026-12-18

## Context
A request for two or more agents needs a parent to list and open as one run. Children are ordinary
`agent_runs` rows that finish at different times, can fail alone, and can be deleted one by one from the
run history. A stored parent status would have to be kept in step with all of that.

## Decision
- `multi_agent_runs` stores only `id`, `workspace_id`, `pr_id`, `ran_at`
  (`server/src/db/schema/runs.ts:62`). Status, counts, duration and cost are derived from the children at
  read time (`server/src/modules/reviews/multi-agent.ts:56`): `running` while any child runs, else `done`.
- `agent_runs.multi_agent_run_id` is nullable with `ON DELETE SET NULL` (`runs.ts:38`, migration
  `0017_last_grey_gargoyle.sql`). A single-agent run has no parent; deleting a parent never deletes runs.
- The parent is created only for 2+ targets (`service.ts:127`).

## Consequences
- No status to update or reconcile: a crashed or reaped child is reflected on the next read, and the
  parent cannot disagree with its children.
- Reads cost a children query per parent; `agent_runs_multi_agent_idx` and `multi_agent_runs_ws_ran_idx`
  cover it.
- A parent whose children were all deleted still exists with `agent_count` 0 and status `done`.
- The parent has no terminal state of its own: it is `done` even when every child failed (see `failed_count`).
