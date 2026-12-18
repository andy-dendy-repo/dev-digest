# Spec: Multi-Agent Review
Spec ID: SPEC-03
Status: approved
Milestone: L07 lab, Feature A
Affected modules: server · client
Supersedes: —
Design sources: lab brief LAB.md "Feature A — Multi-Agent Review" (requirements, repo facts, mockup
corrections, file-ownership boundary) relayed verbatim by the orchestrator on 2026-12-18 · mockups
`designs/01.png` (PR page agent picker), `02.png` (Configure run, no PR), `03.png` (Configure run, PR
picked), `04.png` (results, Columns), `05.png` (results, Tabs + detail) · existing pages: PR page header
"Run Review" dropdown, Agent runs tab (finding cards with Accept / Dismiss, live log, run trace drawer),
sidebar navigation · the unused multi-agent contracts and the `runs` catalog `page.*` strings already in
the repo.

## Problem and user
A reviewer who has several reviewer agents (General, Security, Performance, Test Quality) can today run
one agent, or all enabled agents, on a PR. The agents then run **one after another**, so the wait grows
with every agent, and their results sit in separate accordions on the Agent runs tab. Nothing shows
where the agents agree, where only one of them saw a problem, or where they rate the same problem
differently. The reviewer wants to pick a set of agents, run them **in parallel**, and compare their
findings side by side, with similar findings grouped and disagreements called out, without losing which
agent said what. Findings worth keeping should turn into a learning or an eval case in one click.

## Goals / Non-goals
- Goal: pick any set of agents for a PR, from the PR page or from a new **Multi-Agent Review** page,
  and run them in parallel as one multi-agent run.
- Goal: one agent's failure never stops or cancels the other agents of the same run.
- Goal: a results page per multi-agent run with two views (Columns, Tabs + detail), live status per
  agent while running, totals, and a "Where agents disagree" section with a "Show only conflicts"
  filter.
- Goal: similar findings from different agents are grouped by a deterministic rule (no model call),
  keeping every original finding and its agent.
- Goal: from a finding on the results page: Accept, Dismiss, Learn (store a learning), Turn into eval
  case.
- Goal: estimated time and cost per agent from that agent's past runs, before running.
- Non-goal: Reply to author (shown in mockup 05; out of scope).
- Non-goal: fan-out through worktrees or separate processes; the server runs agents in-process and the
  UI says "parallel" (mockup text "fan-out via worktrees" is replaced).
- Non-goal: a concurrency limiter, queueing or priority between agents (D2).
- Non-goal: resuming an SSE stream from `Last-Event-ID` (D7).
- Non-goal: cancelling or retrying a single agent from the multi-agent pages; a new run is started
  instead. The existing cancel in the run trace drawer, if any, is unchanged.
- Non-goal: Memory, Agent Performance and CI Runs pages or sidebar items (shown in the mockups'
  GLOBAL section); only the Multi-Agent Review item is added here.
- Non-goal: dashboards or lists for learnings and eval cases, running eval cases, or feeding
  learnings into review prompts.
- Non-goal: changing how a single agent reviews (prompt, grounding, scoring) or how findings are
  stored.
- Non-goal: changing the Accept / Dismiss behaviour (e.g. clearing the other status); it is reused as is.
- Non-goal: per-agent icons or colours stored on the agent; agents have neither today (D16).
- Non-goal: exposing multi-agent runs through the `mcp/` tools.
- Non-goal: the 1-agent vs 3-agent measurement as product behaviour; it is a manual verification note
  (NFR "Measurement").

## User stories
- As a reviewer on a PR page, I want to tick the agents I want and start them together, so that I wait
  for the slowest agent instead of the sum of all.
- As a reviewer, I want to see each agent's findings in its own column, with its score, time and cost,
  so that I can compare agents at a glance.
- As a reviewer, I want to see where agents disagree on the same `file:line`, so that I look first at
  issues only one agent caught or that agents rate differently.
- As a reviewer, I want similar findings from several agents grouped but still attributed, so that I
  don't read the same issue four times and still know who flagged it.
- As a reviewer, I want to know roughly how long and how much a run will cost before I start it, so
  that I choose agents knowingly.
- As an agent author, I want to turn a good or wrong finding into an eval case or a learning in one
  click, so that the agent can be checked and improved later.

## Acceptance criteria (EARS)

### Run request and parallel execution (server)
- [ ] AC-1 (P1, ubiquitous) — The review request `POST /pulls/:id/review` shall accept a list of agent ids (`agentIds`) in addition to the existing `agentId` and `all` options, which keep their current behaviour.
- [ ] AC-2 (P1, event) — WHEN a review request selects two or more agents (through `agentIds` or `all`), the system shall create one multi-agent run for the PR and link every child agent run it starts to that multi-agent run.
- [ ] AC-3 (P1, event) — WHEN a review request selects exactly one agent, the system shall start a single agent run with no multi-agent run, as today.
- [ ] AC-4 (P1, event) — WHEN a review request creates a multi-agent run, the system shall return the multi-agent run id together with the started run ids, before any agent finishes.
- [ ] AC-5 (P1, ubiquitous) — The system shall start the review of every selected agent of one request at the same time, without waiting for another agent of that request to finish.
- [ ] AC-6 (P1, ubiquitous) — The system shall load the PR diff and the PR intent once per request and give the same diff and intent to every selected agent.
- [ ] AC-7 (P1, unwanted) — IF one agent's review fails, THEN the system shall mark only that agent's run as failed with its error text and let every other agent of the request continue to completion.
- [ ] AC-8 (P1, unwanted) — IF loading the PR diff fails or the diff is empty, THEN the system shall mark every run of the request as failed with the same error, as today, and start no agent review.
- [ ] AC-9 (P2, unwanted) — IF `agentIds` is empty, has more than 20 entries, or contains an id that is not an agent of the active workspace, THEN the system shall reject the request with an error and create no run and no multi-agent run.
- [ ] AC-10 (P2, ubiquitous) — The system shall treat a repeated id in `agentIds` as one agent.
- [ ] AC-11 (P2, ubiquitous) — The system shall apply the precedence `all` over `agentIds` over `agentId` when a request sets more than one of them.
- [ ] AC-12 (P1, ubiquitous) — The system shall keep showing child runs of a multi-agent run everywhere single runs appear today (Agent runs tab, run history, active runs, trace), unchanged.
- [ ] AC-13 (P2, event) — WHEN a child run is deleted, the system shall remove it from its multi-agent run and keep the other child runs and the multi-agent run.
- [ ] AC-14 (P2, event) — WHEN a multi-agent run is deleted (e.g. together with its PR), the system shall keep any child run that still exists, with its link cleared.

### Reading multi-agent runs (server)
- [ ] AC-15 (P1, event) — WHEN the client requests `GET /multi-agent-runs/:id`, the system shall return the multi-agent run with its PR (id, number, title, repository id), start time, status, totals, one column per child run, the finding groups and the per-group agent takes.
- [ ] AC-16 (P1, ubiquitous) — Each column shall carry the child run id, agent id and name, provider, model, run status (`running`, `done`, `failed`, `cancelled`), error text, verdict, score, summary, duration, cost and the run's findings with severity, category, title, file, start and end line, confidence, rationale, suggested fix and accepted / dismissed times.
- [ ] AC-17 (P1, ubiquitous) — The multi-agent run status shall be `running` while any child run is running and `done` otherwise.
- [ ] AC-18 (P2, ubiquitous) — The total time of a multi-agent run shall be the longest duration among its finished child runs, and its total cost the sum of the known child costs, or no cost when none is known.
- [ ] AC-19 (P1, event) — WHEN the client requests `GET /multi-agent-runs`, the system shall return the 10 most recent multi-agent runs of the active workspace, newest first, each with PR number, PR title, repository id, start time, agent count, failed-agent count, status, total time and total cost.
- [ ] AC-20 (P1, unwanted) — IF a multi-agent run is not in the active workspace, THEN `GET /multi-agent-runs/:id` shall return not found.
- [ ] AC-21 (P2, ubiquitous) — The system shall validate every multi-agent read response against its shared contract, identical in the server and client copies.

### Grouping and disagreements (server, deterministic)
- [ ] AC-22 (P1, ubiquitous) — The system shall compute finding groups for a multi-agent run from the findings of its finished child runs, with no model call.
- [ ] AC-23 (P1, ubiquitous) — The system shall put two findings in the same group when they are on the same file, their line ranges overlap or are adjacent (one starts at most one line after the other ends), and they have the same category or similar titles (D3).
- [ ] AC-24 (P1, ubiquitous) — The system shall add a finding to a group when it matches any finding already in that group, so that every finding belongs to exactly one group (a lone finding forms its own group).
- [ ] AC-25 (P1, ubiquitous) — Each group shall list every original finding it holds with its finding id, run id and agent, without merging or changing any finding.
- [ ] AC-26 (P1, ubiquitous) — Each group shall carry a file, a line (the smallest start line in the group) and a title (the title of its most severe finding; on a tie, of the agent first by name A–Z).
- [ ] AC-27 (P1, ubiquitous) — Each group shall carry one take per child run of the multi-agent run: the highest severity among that agent's findings in the group, or "did not flag" when the agent finished and has no finding in the group, or "no result" when the agent's run failed, was cancelled or is still running.
- [ ] AC-28 (P1, ubiquitous) — The note of a flagging take shall be the title of that agent's most severe finding in the group, cut at 120 characters; non-flagging and no-result takes carry no model-written note.
- [ ] AC-29 (P1, ubiquitous) — The system shall mark a group as a conflict when at least one finished agent did not flag it, or when the flagging agents gave it different severities.
- [ ] AC-30 (P2, ubiquitous) — The system shall order groups conflicts first, then by highest severity (CRITICAL, WARNING, SUGGESTION), then by file and line.

### Estimates (server)
- [ ] AC-31 (P1, event) — WHEN the client requests `GET /run-estimates`, the system shall return for each agent of the active workspace the average duration and the average cost of its last 20 completed (`done`) runs on any PR, and the number of runs used.
- [ ] AC-32 (P2, ubiquitous) — The system shall average duration over runs with a known duration and cost over runs with a known cost, and return no value for a figure that has no such run.

### Learn and Turn into eval case (server)
- [ ] AC-33 (P1, event) — WHEN the client sends `POST /findings/:id/learn`, the system shall store one learning in the workspace memory with scope `repo` (the PR's repository), whose text is the finding's title and rationale and whose sources are the finding id, run id, agent id and PR id.
- [ ] AC-34 (P1, event) — WHEN the client sends `POST /findings/:id/eval-case`, the system shall store one eval case owned by the finding's agent, named after the finding's title, whose input diff is the hunk of the PR diff that contains the finding's start line and whose expected output is the finding (severity, category, title, file, start and end line, rationale, suggested fix).
- [ ] AC-35 (P2, unwanted) — IF no hunk of the finding's file contains its start line, THEN the system shall use that file's whole diff as the eval case's input diff.
- [ ] AC-36 (P2, unwanted) — IF the PR diff for the finding's file cannot be obtained, THEN `POST /findings/:id/eval-case` shall return the error reason `diff_unavailable` and store nothing.
- [ ] AC-37 (P2, unwanted) — IF the finding's agent no longer exists, THEN `POST /findings/:id/eval-case` shall return the error reason `agent_missing` and store nothing.
- [ ] AC-38 (P2, event) — WHEN Learn or Turn into eval case is requested again for a finding that already has a learning or eval case from this feature, the system shall return the existing record marked as not newly created and store nothing new.
- [ ] AC-39 (P1, unwanted) — IF the finding is not in the active workspace, THEN both endpoints shall return not found and store nothing.
- [ ] AC-40 (P1, ubiquitous) — Accept and Dismiss on the multi-agent pages shall use the existing finding accept and dismiss actions, with their current behaviour.

### Agent picker on the PR page (client)
- [ ] AC-41 (P1, event) — WHEN the user opens the "Run Review" dropdown on the PR page, the system shall show a "Pick agents to run" list with one row per agent: checkbox, agent name and its estimated time (AC-31), or "—" when there is no estimate.
- [ ] AC-42 (P2, event) — WHEN the dropdown opens, the system shall pre-check every enabled agent and leave disabled agents unchecked.
- [ ] AC-43 (P1, event) — WHEN the user activates "Clear", the system shall uncheck every agent.
- [ ] AC-44 (P1, state) — WHILE two or more agents are checked, the dropdown shall show the primary button "Run multi-agent review (N)", N being the number of checked agents.
- [ ] AC-45 (P2, state) — WHILE exactly one agent is checked, the primary button shall read "Run review".
- [ ] AC-104 (P2, event) — WHEN the user starts a run with exactly one agent checked, the system shall start a single run of that agent and switch to the Agent runs tab, as today.
- [ ] AC-46 (P1, state) — WHILE no agent is checked, the primary button shall be disabled.
- [ ] AC-47 (P1, event) — WHEN the user starts a run with two or more agents, the system shall send one review request with the checked agent ids and, on success, navigate to that multi-agent run's results page.
- [ ] AC-48 (P2, ubiquitous) — The dropdown shall keep a "Configure agents…" link that opens the Agents page.
- [ ] AC-49 (P2, state) — WHILE a run request is in flight, the primary button shall be disabled.
- [ ] AC-50 (P2, unwanted) — IF the run request fails, THEN the system shall keep the dropdown selection and show the error as the PR page shows run errors today.

### Multi-Agent Review page — Configure run (client)
- [ ] AC-51 (P1, ubiquitous) — The sidebar shall show a "GLOBAL" section with a "Multi-Agent Review" item that opens the Multi-Agent Review page and is highlighted on that page and on its results pages.
- [ ] AC-52 (P1, state) — WHILE the workspace has no multi-agent run, or the page was opened through "New run" or "Configure run", the Multi-Agent Review page shall show the Configure run form: title "Run a Multi-Agent Review", a subtitle, step 1 "Pull request" and step 2 "Agents to run".
- [ ] AC-53 (P1, ubiquitous) — Step 1 shall offer a pull-request picker listing the pull requests of the active repository, as `#<number> · <title>`.
- [ ] AC-54 (P1, state) — WHILE no pull request is picked, step 2 shall show the empty state "Pick a pull request first" and the run button shall be disabled.
- [ ] AC-55 (P1, state) — WHILE a pull request is picked, step 2 shall show one card per agent with a checkbox, the agent name, its one-line description and its estimate "<time> · <cost>" (AC-31), with "—" for a missing figure.
- [ ] AC-56 (P2, ubiquitous) — Agent cards shall start unchecked, and a "Select all" link shall check every card.
- [ ] AC-57 (P1, ubiquitous) — The run button shall read "Run multi-agent review (N)" and be enabled only while a pull request is picked and at least two agents are checked.
- [ ] AC-58 (P2, state) — WHILE at least one checked agent has an estimate, the run button shall be followed by "≈ <longest estimated time> · <sum of estimated costs> · parallel", computed over the checked agents that have the figure.
- [ ] AC-59 (P1, event) — WHEN the user activates the run button, the system shall send one review request with the picked pull request and the checked agent ids and, on success, navigate to the results page of the new multi-agent run.
- [ ] AC-60 (P2, unwanted) — IF the active repository has no pull requests, THEN the picker shall show "No pull requests in this repository" with a link to the Pull Requests page.
- [ ] AC-61 (P2, unwanted) — IF the workspace has no agents, THEN step 2 shall show an empty state with a link to the Agents page.
- [ ] AC-62 (P3, ubiquitous) — A checked agent card shall show a coloured border, the colour taken from a fixed palette by the agent's position in the list.

### Multi-Agent Review page — recent runs (client)
- [ ] AC-63 (P1, state) — WHILE the workspace has at least one multi-agent run and the Configure run form is not requested, the Multi-Agent Review page shall show the recent multi-agent runs (AC-19) newest first and a "New run" button.
- [ ] AC-64 (P1, ubiquitous) — Each recent run row shall show PR number and title, agent count, start time, status (running, done, or done with N failed), total time and total cost, and open that run's results page when activated.
- [ ] AC-65 (P1, event) — WHEN the user activates "New run", the system shall show the Configure run form.

### Results page — header and views (client)
- [ ] AC-66 (P1, ubiquitous) — The results page shall be addressed by the multi-agent run id, so that reloading or sharing its URL reopens the same run.
- [ ] AC-67 (P1, ubiquitous) — The results page shall show the breadcrumb "Multi-Agent Review › #<PR number>", the title "Multi-Agent Review", "<N> selected agents · parallel", the PR number and title, and totals "<N> agents · parallel · <total time> total · <total cost>".
- [ ] AC-68 (P2, event) — WHEN the user activates "Configure run", the system shall open the Configure run form with this run's pull request picked, when it belongs to the active repository, and this run's agents checked.
- [ ] AC-69 (P1, ubiquitous) — The results page shall offer a Columns | Tabs switch, Columns by default, with the chosen view kept in the URL.
- [ ] AC-70 (P1, state) — WHILE any child run is running, the results page shall re-request the multi-agent run every 3 seconds and stop when the status is `done`.

### Results page — Columns view (client)
- [ ] AC-71 (P1, state) — WHILE the Columns view is shown, the results page shall show one column per child run, ordered by agent name A–Z.
- [ ] AC-72 (P1, ubiquitous) — Each column header shall show the agent name, its duration and cost, and its score ring (no ring while it has no score).
- [ ] AC-73 (P1, state) — WHILE a child run is running, its column shall show a running status with elapsed time and a live log of that run (reused live log stream).
- [ ] AC-74 (P2, ubiquitous) — The results page shall keep at most 4 live log streams open at once, for the first running columns in display order; other running columns show the running status without a log until a stream frees up.
- [ ] AC-75 (P1, state) — WHILE a child run is failed or cancelled, its column shall show that status and the run's error text, and no findings.
- [ ] AC-76 (P1, state) — WHILE a child run is done, its column shall show one card per finding with a severity icon, the title, `file:line` in monospace and a left border coloured by severity, ordered CRITICAL, WARNING, SUGGESTION, then by file and line.
- [ ] AC-77 (P2, state) — WHILE a child run is done and has no findings, its column shall show "No findings".
- [ ] AC-78 (P1, ubiquitous) — Each column footer shall show "View trace" and "<N> findings".
- [ ] AC-79 (P1, event) — WHEN the user activates "View trace" in a column or a summary card, the system shall open the existing run trace drawer for that child run, live while the run is running.
- [ ] AC-80 (P2, state) — WHILE there are more columns than fit the page width, the Columns view shall scroll horizontally and keep every column at the same width.

### Results page — Tabs + detail view (client)
- [ ] AC-81 (P1, state) — WHILE the Tabs view is shown, the results page shall show one tab per child run labelled with the agent name and its score, in the order of AC-71, with the first tab selected.
- [ ] AC-82 (P1, ubiquitous) — The selected tab shall show a summary card with the score ring, agent name, run summary, "View trace", duration and cost.
- [ ] AC-83 (P1, ubiquitous) — Below the summary card, the selected tab shall list the run's findings as collapsed cards with severity icon, title, category chip, `file:line` and confidence as a percentage, ordered as in AC-76.
- [ ] AC-84 (P1, event) — WHEN the user expands a finding card, the system shall show its explanation (rationale), a "Suggested fix" block when the finding has one, and the actions Accept, Dismiss, Learn and Turn into eval case.
- [ ] AC-85 (P1, event) — WHEN Accept or Dismiss succeeds, the finding card shall show its accepted or dismissed tag.
- [ ] AC-86 (P1, event) — WHEN Learn or Turn into eval case succeeds, the action button shall show a done state ("Learned", "Eval case added") and be disabled for that finding until reload.
- [ ] AC-87 (P2, unwanted) — IF Learn or Turn into eval case fails, THEN the system shall show the failure reason (`diff_unavailable`, `agent_missing` or a generic error) and keep the button enabled.
- [ ] AC-88 (P2, state) — WHILE the selected tab's run is running, failed or cancelled, the tab shall show the same status as its column (AC-73, AC-75) in place of the findings.

### Where agents disagree (client, both views)
- [ ] AC-89 (P1, ubiquitous) — Both views shall show a "Where agents disagree" section below the agent results, with one card per finding group (AC-30 order).
- [ ] AC-90 (P1, ubiquitous) — Each group card header shall show the group's `file:line` and title.
- [ ] AC-91 (P1, ubiquitous) — Each group card shall show one cell per child run with the agent name and either a severity badge with the take's note, "did not flag", or "no result".
- [ ] AC-92 (P1, ubiquitous) — The section shall have a "Show only conflicts" toggle, off by default; while it is on, only conflict groups are shown.
- [ ] AC-93 (P1, event) — WHEN the user expands a group card, the system shall show every original finding in the group with its agent name, severity, title and `file:line`.
- [ ] AC-94 (P2, state) — WHILE "Show only conflicts" is on and no group is a conflict, the section shall show "All agents agree."
- [ ] AC-95 (P2, state) — WHILE no child run has findings, the section shall show "No findings to compare."
- [ ] AC-96 (P2, state) — WHILE any child run is running, the section shall show "Updates as agents finish" above the groups.

### Loading, errors, i18n, accessibility (client)
- [ ] AC-97 (P2, state) — WHILE a multi-agent run, the recent runs, the agents or the estimates are loading, the affected area shall show skeleton placeholders.
- [ ] AC-98 (P1, unwanted) — IF the multi-agent run is not found, THEN the results page shall show "Multi-agent run not found" with a link to the Multi-Agent Review page.
- [ ] AC-99 (P2, unwanted) — IF a multi-agent read fails, THEN the affected area shall show an error message with a Retry button.
- [ ] AC-100 (P2, ubiquitous) — Every label and message of this feature shall come from the message catalogs (the existing `runs` catalog, extended), including unit letters in time labels.
- [ ] AC-101 (P2, ubiquitous) — Agent checkboxes, the Columns | Tabs switch, agent tabs, the "Show only conflicts" toggle, expand controls and finding actions shall be operable with the keyboard and expose their checked, selected, pressed or expanded state to assistive technology.
- [ ] AC-102 (P2, ubiquitous) — Severity and takes shall be conveyed by text as well as colour.
- [ ] AC-103 (P3, event) — WHEN a child run's status changes to done, failed or cancelled, the system shall announce "<agent> finished" or "<agent> failed" politely to assistive technology.

## Edge cases
- One of four agents has no OpenRouter key / provider error / timeout → its run fails with its error,
  the others finish; its column shows the error, its takes read "no result", it doesn't make groups
  conflicts (AC-7, AC-27, AC-29, AC-75).
- Diff can't be loaded or is empty → every child fails with the same error; the results page shows four
  failed columns and "No findings to compare." (AC-8, AC-95).
- `all: true` with two or more enabled agents (e.g. the MCP or an old client) → a multi-agent run is
  created too; the PR page still shows the children as normal runs (AC-2, AC-12).
- `all: true` with one enabled agent, or `agentIds` with one id → single run, no parent (AC-3).
- `agentIds` with a deleted or foreign agent id → whole request rejected, nothing created (AC-9).
- Disabled agent checked in the picker or on the Configure page → it runs (the server accepts a disabled
  agent by id, as `agentId` does today).
- Double click on the run button / two tabs → the button is disabled while in flight (AC-49); two
  separate requests still create two multi-agent runs (no dedupe). The existing 10 requests/min rate
  limit on the review route applies.
- Server restarts mid-run → the boot reaper marks running children failed; polling shows them failed;
  the live log closes because the column is no longer running (AC-70, AC-75).
- More than 4 agents running → only 4 live logs at once, because browsers allow ~6 HTTP/1.1
  connections per origin and polling plus other requests need the rest (AC-74, D18).
- A child run deleted from the PR page → its column disappears; a multi-agent run whose children are all
  deleted shows no columns and "No findings to compare." (AC-13).
- PR deleted → the multi-agent run goes with it; its results URL shows "not found" (AC-14, AC-98).
- Two findings of the same agent in one group → one take with the highest severity (AC-27).
- Findings on the same file and adjacent lines but different categories and unrelated titles → separate
  groups (AC-23).
- Agent flags with CRITICAL, another with WARNING at the same place → one group, conflict (AC-29).
- All finished agents flag the same place with the same severity → one group, not a conflict, hidden by
  "Show only conflicts" (AC-29, AC-92).
- Learn / eval case pressed twice, or after reload → the existing record is returned, nothing duplicated
  (AC-38).
- Eval case for a PR whose diff isn't stored and whose clone is unavailable → `diff_unavailable`
  (AC-36).
- Agent with no past completed runs → "—" estimate; header estimate ignores it (AC-32, AC-58).
- Agent without a description → the card shows no description line.
- "Configure run" from a run of another repository → the form opens without a picked PR, agents checked
  (AC-68).
- Very long finding title or file path → cut with an ellipsis on one line in cards; full text in the
  expanded card and as an accessible name.
- A finding marked accepted and later dismissed → both tags may show, as today (non-goal to change).

## Contracts & module interactions
Contract names and fields only; exact shapes are fixed in the plan. New and changed contracts live in
the shared contracts (server copy, synced to the client copy). The existing unused `MultiAgentRun`,
`AgentColumn`, `Conflict` contracts are reshaped for this feature (D11).

| Route / contract | Direction | Fields |
|---|---|---|
| `POST /pulls/:id/review` (existing) | client → server | `RunRequest` gains `agentIds?: string[]` (1–20). → `ReviewRunResponse` gains `multi_agent_run_id: string \| null`. Returns at once; agents run in the background. Rate limit unchanged (10/min). |
| `GET /multi-agent-runs` | client → server | → `MultiAgentRunSummary[]` (10 newest of the workspace): `id, pr_id, pr_number, pr_title, repo_id, ran_at, agent_count, failed_count, status: running \| done, total_duration_ms \| null, total_cost_usd \| null`. |
| `GET /multi-agent-runs/:id` | client → server | → `MultiAgentRun`: the summary fields + `columns: AgentColumn[]` + `groups: FindingGroup[]`. `AgentColumn`: `run_id, agent_id \| null, agent_name, provider, model, status: running \| done \| failed \| cancelled, error, verdict, score, summary, duration_ms, cost_usd, findings[]` (finding fields of AC-16). `FindingGroup`: `id, file, line, title, conflict, members[{ finding_id, run_id, agent_id }], takes[{ run_id, agent_name, take: <severity> \| did_not_flag \| no_result, note \| null }]`. No model call. |
| `GET /run-estimates` | client → server | → `AgentEstimate[]`: `agent_id, runs, avg_duration_ms \| null, avg_cost_usd \| null`. |
| `POST /findings/:id/learn` | client → server | No body. → `{ memory_id, created }`. Not found for a foreign finding. |
| `POST /findings/:id/eval-case` | client → server | No body. → `{ eval_case_id, created }`; error reasons `diff_unavailable`, `agent_missing`. |
| `POST /findings/:id/accept`, `/dismiss` (existing) | client → server | Unchanged. |
| `GET /runs/:id/events` SSE, `GET /runs/:id/trace` (existing) | client → server | Unchanged; one stream per running column (max 4), trace drawer per child run. |
| Storage | server → Postgres | Existing multi-agent run record (workspace, PR, start time) as the parent; a nullable link from each child agent run to it (cleared when the parent is deleted); learnings in the existing memory store; eval cases in the existing eval-case store. One new migration. |

```mermaid
sequenceDiagram
  participant C as Client (picker or Configure run)
  participant S as server reviews
  participant DB as Postgres
  participant L as LLM (OpenRouter, per agent)
  C->>S: POST /pulls/:id/review {agentIds}
  S->>DB: create multi-agent run + one running child run per agent
  S-->>C: {multi_agent_run_id, runs[]}
  C->>C: navigate to results page
  Note over S: load diff + intent once
  par one task per agent, all at once
    S->>L: review call (agent A)
    L-->>S: findings A
    S->>DB: persist run A (done or failed)
  and
    S->>L: review call (agent B)
    L-->>S: error
    S->>DB: mark run B failed (A unaffected)
  end
  loop every 3 s while any child running
    C->>S: GET /multi-agent-runs/:id
    S->>DB: read children + findings
    S->>S: group findings, derive takes (no LLM)
    S-->>C: columns, groups, totals
  end
  C->>S: GET /runs/:id/events (per running column, max 4)
  S-->>C: live log events
```

```mermaid
flowchart TD
  F[findings of finished child runs] --> P{same file AND ranges overlap or adjacent?}
  P -- no --> SEP[different groups]
  P -- yes --> Q{same category OR similar title?}
  Q -- no --> SEP
  Q -- yes --> G[same group, originals kept with agent]
  G --> T[one take per child run]
  T --> T1[flagged: highest severity + title note]
  T --> T2[finished, not in group: did not flag]
  T --> T3[failed, cancelled, running: no result]
  T1 --> X{any did-not-flag OR severities differ?}
  T2 --> X
  X -- yes --> CF[conflict]
  X -- no --> AG[agreement]
```

```mermaid
stateDiagram-v2
  [*] --> running : child run created
  running --> done : review persisted
  running --> failed : agent error, diff error, or server restart
  running --> cancelled : existing cancel
  done --> [*]
  failed --> [*]
  cancelled --> [*]
```

## Design review
- Sources reviewed: mockups 01–05 (opened as images), the lab brief, the current PR header dropdown
  (single-select: "Run all enabled agents", one row per agent, "Configure agents"), the Agent runs tab
  (finding cards with severity, category, `file:line`, confidence, rationale, suggested fix, Accept /
  Dismiss), the run trace drawer (opened by run id, live when running), the live log stream (fed by
  events, no connection of its own), the sidebar (WORKSPACE and SKILLS LAB only; no GLOBAL section;
  active-key mapping for `/multi-agent` already exists), the `runs` catalog's unused `page.*` strings.
- Mockup corrections applied: real seeded agents (General, Security, Performance, Test Quality
  Reviewer, all OpenRouter `deepseek/deepseek-v4-flash`) instead of Junior Mentor / Customer-Facing /
  Architecture and gpt-* models; "parallel" instead of "fan-out via worktrees"; Reply to author omitted.
- Mockup 02 shows the run button "(4)" looking enabled with no PR picked; the brief says disabled →
  disabled (AC-54, AC-57).
- Mockups 04/05 show a different note per non-flagging agent ("Not a security concern"); that text would
  need a model call → a generic "did not flag" (D4, AC-28).
- Mockup 03 shows per-agent icons and colours; agents have neither → generic icon, palette colour by
  position (D16, AC-62).
- Gaps and missing states the mockups don't show, now specified: recent runs list (AC-63, AC-64), running
  column (AC-73, AC-74), failed / cancelled column (AC-75), no findings (AC-77, AC-95), all agree
  (AC-94), partial results while running (AC-96), not found (AC-98), load errors (AC-99), loading
  (AC-97), no PRs / no agents (AC-60, AC-61), single-agent pick in the dropdown (AC-45), estimate missing
  (AC-32, AC-58).
- Corner cases: see *Edge cases*.
- UX proposals (status set under the orchestrator's instruction to choose the simplest option,
  2026-12-18; the user can overrule):
  - P1 Expandable group card showing the original findings with attribution — why: the brief requires
    groups to be expandable without losing originals — cost S — status: accepted (AC-93).
  - P2 Polite announcement when an agent finishes — why: a screen-reader user otherwise can't follow
    parallel progress — cost S — status: proposed (AC-103, P3).
  - P3 Chosen view (Columns | Tabs) kept in the URL — why: reload and sharing keep the view — cost S —
    status: accepted (AC-69).
  - P4 Per-agent cancel / retry on the results page — cost M — status: rejected (Non-goals).

## Decisions made without the user
The orchestrator answered from the lab brief; where it was silent, spec-creator chose the simplest
option. The user can overrule any of them.
- D1 **`agentIds` added to the run request; ≥2 agents → one multi-agent run parent; children linked by a
  nullable reference cleared when the parent is deleted; one new migration; single-agent runs have no
  parent** (AC-1 … AC-4, AC-14) — orchestrator decision 1.
- D2 **All selected agents start at once, no limiter; diff and intent prepared once; a failure is recorded
  on its own run and never cancels siblings** (AC-5 … AC-7) — orchestrator decision 2.
- D3 **Grouping rule:** same file + line ranges overlapping or adjacent (gap ≤ 1 line) + (same category
  OR similar titles). "Similar titles" = word overlap (Jaccard over lower-cased word tokens, punctuation
  removed) ≥ 0.5. Transitive membership; computed on the server at read time and returned by the
  multi-agent read endpoint (AC-22 … AC-26) — orchestrator decision 3; thresholds chosen by
  spec-creator as the simplest checkable values.
- D4 **Disagreements are derived from groups**; conflict = some finished agent did not flag it or
  severities differ; flagger note = finding title; non-flaggers get a generic "did not flag" with no
  LLM call (AC-27 … AC-29) — orchestrator decision 4. Failed / cancelled / running agents get "no
  result" and don't create conflicts (spec-creator: they never reviewed the code).
- D5 **Estimates = average duration and cost of the agent's last 20 completed runs, any PR; "—" when
  none; header = longest time · summed cost** (AC-31, AC-32, AC-58) — orchestrator decision 5; the
  20-run window chosen by spec-creator so a model change doesn't skew estimates forever.
- D6 **Results route keyed by multi-agent run id; `/multi-agent-review` lists the latest runs with a
  "New run" button when any exist; the PR-page picker starts a run and navigates to results** (AC-47,
  AC-63 … AC-66) — orchestrator decision 6. Recent list = 10 newest of the workspace (spec-creator).
- D7 **Live status: reuse the per-run SSE stream and the live log stream per column; poll the
  multi-agent read endpoint while any child runs; no `Last-Event-ID`** (AC-70, AC-73) — orchestrator
  decision 7; poll interval 3 s chosen by spec-creator (the active-runs poll uses 4 s).
- D8 **Accept / Dismiss reuse the existing finding actions; Learn and Turn into eval case are one new
  endpoint each, in the reviews area** (AC-33 … AC-40) — orchestrator decision 8; the existing actions
  were verified to exist.
- D9 **"parallel" everywhere, no Reply to author** — orchestrator decision 9.
- D10 **All strings via the message catalogs; reuse existing UI kit components** (AC-100) — orchestrator
  decision 10. Catalog: extend the existing `runs` catalog, which already holds the multi-agent `page.*`
  strings and is loaded in the browser (spec-creator).
- D11 **Reshape the existing unused multi-agent contracts** instead of adding parallel ones; their
  documented routes (`/pulls/:id/multi-agent-run`, `/pulls/:id/multi-agent`) were never built and are
  replaced by the routes in *Contracts* (spec-creator; researcher found no use).
- D12 **`ReviewRunResponse` gains `multi_agent_run_id`** — the client needs it to navigate; additive,
  nullable (spec-creator).
- D13 **Request precedence `all` > `agentIds` > `agentId`**, keeping today's "`all` wins" (AC-11);
  `agentIds` validated all-or-nothing, max 20, duplicates collapsed (AC-9, AC-10) (spec-creator).
- D14 **PR page picker pre-checks enabled agents and keeps one-agent runs on today's path**; the
  Configure page starts with nothing checked and requires ≥2 agents (AC-42, AC-45, AC-104, AC-56, AC-57) —
  follows mockup 01 ("Clear" implies a pre-selection) and mockup 03 ("Select all"), and the page's
  purpose (spec-creator).
- D15 **Learn content = finding title + rationale, scope `repo`; eval case input = the diff hunk
  containing the finding's start line, else the file's whole diff, else `diff_unavailable`; both
  idempotent per finding** (AC-33 … AC-38) — brief + spec-creator for fallbacks and dedupe.
- D16 **No stored agent icon or colour**: generic icon; checked-card colour from a fixed palette by
  position (AC-62) (spec-creator).
- D17 **Column and tab order = agent name A–Z; findings by severity then file and line; groups conflicts
  first** (AC-30, AC-71, AC-76) (spec-creator).
- D18 **At most 4 live log streams at once** (AC-74) — browsers cap HTTP/1.1 connections per origin at
  about 6, and the page also polls; 4 covers the four seeded agents (spec-creator).
- D19 **Total time = longest child duration** (the parallel wall clock, approximately); **total cost =
  sum of known costs** (AC-18) (spec-creator).
- D20 **PR picker lists the active repository's pull requests**; the recent runs list is workspace-wide
  (AC-19, AC-53) — the sidebar repo switcher already sets the active repository (spec-creator).
- D21 **File ownership:** this feature does not touch the CI module, CI schema, the eval-CI contract,
  the agent runner, a CI Runs page or the agent page CI tab; shared files (sidebar nav, shell catalog,
  app-shell helpers, module index, schema barrel, migrations) get small additive edits only — lab brief.

## Non-functional requirements
- Wall clock: for a run of N agents, the time from the request to the last child finishing shall be close
  to the slowest agent, not the sum — check: with an LLM mock that delays each call 2 s, a 3-agent run
  finishes in under 4 s (sequential would take ≥ 6 s).
- Failure isolation: check — with a mock that fails one of three agents, the other two runs end `done`
  with findings, the failing one `failed` with its error (AC-7).
- Cost: exactly one review model call per selected agent per run; grouping, takes, conflicts, estimates,
  Learn and eval case make no model call — check: an LLM mock counts N calls for N agents and none for
  the read, estimate, learn and eval-case routes.
- Limits: `agentIds` ≤ 20 (AC-9); recent runs list 10 (AC-19); live log streams ≤ 4 per page (AC-74);
  poll every 3 s only while running (AC-70).
- Security: every new route checks the active workspace and answers not found for foreign ids (AC-20,
  AC-39); finding text (model output) is shown with the same rendering as the Agent runs tab and stored
  in learnings and eval cases as data; no API key or model text appears in logs of the new routes.
- Accessibility: AC-101 … AC-103; severity never by colour alone.
- i18n: every string from the catalogs (AC-100), including "parallel", "did not flag", "no result",
  "Show only conflicts", "Learned", "Eval case added".
- Contract drift: the two copies of the shared contracts stay identical — check: the CI drift job passes.
- Measurement (manual verification, not a feature): run the same PR with 1 agent and with 3 agents and
  record tokens in/out, cost and wall clock of each in the PR description; expected: tokens and cost
  roughly ×3, wall clock close to the slowest agent.

## Inputs and provenance
- Selected agents — user (picker / Configure run) — DB (agents of the workspace).
- PR diff and intent, loaded once per request — [reused: review run executor] — clone, stored PR files
  as fallback; DB (intent).
- Child run results (findings, score, verdict, summary, duration, cost, error) — [reused: single-agent
  review, 1 LLM call per agent as today] — LLM via OpenRouter; DB.
- Multi-agent run parent and child link — [deterministic: server] — DB.
- Finding groups, takes, conflicts, totals — [deterministic: server] — DB findings, no LLM.
- Estimates — [deterministic: server] — DB past runs.
- Learning and eval case records — [deterministic: server] — DB; eval input diff from the PR diff.
- Live log — [reused: run SSE stream + live log stream] — server in-memory run bus.
- Trace — [reused: run trace drawer] — DB trace.
- Accept / Dismiss — [reused: existing finding actions] — DB.
- AC-1 … AC-8, AC-12 — from: request (brief: parallel execution, `RunRequest`, parent groups children,
  failure isolation) + researcher (executor is sequential today; diff and intent loaded once; failAll on
  diff error); decided by orchestrator 2026-12-18 (D1, D2).
- AC-9 … AC-11, AC-13, AC-14 — decided by spec-creator 2026-12-18 (D1, D13).
- AC-15 … AC-21 — from: request (results page data) + researcher (unused multi-agent contracts, run and
  finding fields); decided 2026-12-18 (D6, D11, D19).
- AC-22 … AC-30 — from: request (grouping heuristic, disagreements); decided by orchestrator 2026-12-18
  (D3, D4), thresholds and order by spec-creator (D3, D17).
- AC-31, AC-32 — from: request (estimates from past runs) + researcher (no stats endpoint; duration and
  cost stored per run); decided 2026-12-18 (D5).
- AC-33 … AC-40 — from: request (Learn, Turn into eval case, Accept, Dismiss) + researcher (memory and
  eval-case stores exist unused; accept / dismiss routes exist; per-file patches stored only for PRs
  opened in the UI); decided 2026-12-18 (D8, D15).
- AC-41 … AC-50, AC-104 — from: design (mockup 01) + request + researcher (current single-select dropdown);
  decided 2026-12-18 (D14).
- AC-51 … AC-62 — from: design (mockups 02, 03) + request; decided 2026-12-18 (D10, D14, D16, D20).
- AC-63 … AC-65 — from: request ("opening the page with past runs shows the latest first"); decided by
  orchestrator 2026-12-18 (D6).
- AC-66 … AC-80 — from: design (mockup 04) + request (Columns, live status, View trace); decided
  2026-12-18 (D7, D17, D18).
- AC-81 … AC-88 — from: design (mockup 05) + request (Tabs + detail, actions).
- AC-89 … AC-96 — from: design (mockups 04, 05) + request (Where agents disagree, Show only conflicts,
  expandable groups).
- AC-97 … AC-103 — from: design review (missing states) + NFR (i18n, accessibility); AC-103 is a
  proposed UX item (P2).

## Untrusted inputs
- Finding text (title, rationale, suggested fix, category) — model output shaped by PR content — risk:
  markup, links or misleading instructions shown to the reader, or carried into learnings and eval cases
  — handling: rendered exactly as the Agent runs tab renders findings today; stored as data; group notes
  reuse the finding title cut to 120 characters, never new model text.
- File paths in findings — model output, grounded by the engine — risk: crafted paths in `file:line`
  labels — handling: shown as text; no navigation added by this feature.
- PR title and number in the picker, recent runs and header — PR author — risk: markup — handling: plain
  text.
- Request bodies (`agentIds`) — anyone who can reach the local API — risk: foreign or forged ids, huge
  lists — handling: workspace check, max 20, all-or-nothing validation (AC-9).
- Route ids (`/multi-agent-runs/:id`, `/findings/:id/learn|eval-case`) — risk: reading or writing
  another workspace's data — handling: not found for foreign ids (AC-20, AC-39).
- Learnings stored for later use — risk: a future feature that feeds memory into prompts would carry
  model-written text — handling: out of scope here; such a feature must fence memory as untrusted.

## Open questions
None. Points that would normally be asked were decided under the orchestrator's instruction to choose
the simplest option (2026-12-18) and are listed in *Decisions made without the user* (D1–D21) for the
user to confirm or overrule.
