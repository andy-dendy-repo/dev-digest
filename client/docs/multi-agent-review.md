# Multi-Agent Review (client)

**Explanation.** The UI surfaces of a multi-agent run. API and grouping rules:
[../../server/docs/multi-agent-runs.md](../../server/docs/multi-agent-runs.md). Route map: [../README.md](../README.md).

```mermaid
flowchart LR
  PR["PR page: RunReviewDropdown picker"] -->|"2+ agents"| RES["/multi-agent-review/[runId]"]
  CFG["/multi-agent-review: Configure run form"] -->|"POST review, agentIds"| RES
  LIST["/multi-agent-review: Recent runs"] --> RES
  RES -->|"Run again (configure=1&pr&agents)"| CFG
```

## Entry points

- **PR page picker** — `RunReviewDropdown` with `AgentPickerPanel`
  (`client/src/app/repos/[repoId]/pulls/[number]/_components/RunReviewDropdown/`). Enabled agents start
  checked, each row shows the agent's average duration from `/run-estimates`. One checked agent sends
  `{ agentId }` (plain run, stays on the page); two or more send `{ agentIds }` and navigate to
  `/multi-agent-review/<multi_agent_run_id>`.
- **`/multi-agent-review`** (`MultiAgentReviewView.tsx`) — lists the recent runs (`RecentRuns`) with a "New run"
  button. It shows `ConfigureRunForm` instead when `?configure=1` is set or the workspace has no run yet;
  `?pr=<prId>&agents=a,b` pre-fills it. The form picks a PR of the active repo and at least 2 agents, shows
  each agent's estimate and a combined one (longest time, summed cost — `ConfigureRunForm/helpers.ts`), and
  opens the results page. The sidebar entry is in `client/src/vendor/ui/nav.ts`.

## Results page `/multi-agent-review/[runId]`

`MultiAgentRunView.tsx` reads `GET /multi-agent-runs/:id` through `useMultiAgentRun`
(`client/src/lib/hooks/multi-agent.ts`), which refetches every 3 s while the run's status is `running`.

- **Header** (`RunHeader`) with the Columns | Tabs switch. View and open trace live in the URL
  (`?view=tabs`, `?trace=<runId>`; `useRunViewParams.ts`); Columns is the default and an unknown `view`
  falls back to it.
- **Columns** (`AgentColumns`) show every agent side by side; **Tabs** (`AgentTabs`) show one agent at a time
  with its findings as `FindingCard`s (Accept, Dismiss, Learn, Turn into eval case). Running, failed and
  cancelled children render `ColumnStatus` instead of findings.
- **Live logs** — running columns stream their events over SSE, but only the first 4 running columns in
  display order get a log (`LIVE_LOG_LIMIT = 4`, `constants.ts`; `liveLogRunIds` in `helpers.ts`), one
  connection each.
- **Where agents disagree** (`DisagreementsSection`) renders the server's `groups`: a card per group with a
  cell per agent (severity and note, "did not flag" or "no result"), a "Show only conflicts" toggle and an
  expandable list of the member findings.
- **Learn / eval case** — `FindingCaptureActions` calls `POST /findings/:id/learn` and `/eval-case`; success
  disables the button, a failure shows its reason inline (no toast).
- **Trace** — `RunTraceDrawer` (promoted to `client/src/components/run-trace-drawer/`) opens for `?trace`.
- 404 shows a not-found state with a link back to the list.

## Shared pieces changed

`FindingCard` has an `extraActions` slot (used by the capture buttons); the run-log helper
`eventsToLog` lives in `client/src/lib/run-log.ts`. Strings are in `client/messages/en/runs.json`.
