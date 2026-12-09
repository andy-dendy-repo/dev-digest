---
name: workflow-retro
description: Retrospective of one Claude Code run of the SDD pipeline (spec-creator → implementation-planner → implementer / test-writer → architecture-reviewer → plan-verifier) — tokens, cache reads, tool calls, duration and parallelism per agent, nested subagents included, read from the session transcripts on disk; turns them into concrete actions and appends one line to docs/retros/ledger.md. Run manually after a full pipeline run ("workflow retro", "how much did that run cost", "retro the pipeline"). Mode `deep` reads every subagent transcript, because the parent's usage does not include its children's.
disable-model-invocation: true
---

# workflow-retro

Measure a finished pipeline run and decide what to change before the next one. Read-only on
transcripts; the only file it writes is `docs/retros/ledger.md`.

## 1. Collect
From the repo root:

```sh
node .claude/skills/workflow-retro/scripts/retro.mjs --deep            # latest session other than this one, all subagents
node .claude/skills/workflow-retro/scripts/retro.mjs --session <id> --deep
node .claude/skills/workflow-retro/scripts/retro.mjs --deep --json     # for comparing runs
```

- **quick** (no `--deep`): the main transcript only — what the parent session saw.
- **deep**: also `~/.claude/projects/<project>/<session>/subagents/agent-*.jsonl` (+ `.meta.json`
  for type, model and spawn depth). Use it for any run that delegated work; the parent's numbers
  leave out its children.

Without `--session` it takes the newest transcript **other than the session running it**
(`CLAUDE_CODE_SESSION_ID`), so run it in a fresh session right after the pipeline — or pass
`--session <id>` (transcript file names under `~/.claude/projects/<project>/`). Usage is deduplicated
by message id. Duration is **active time**: gaps longer than `--idle-gap` minutes (default 10)
between events are dropped, so time spent waiting for your answers doesn't count. Peak concurrency
is the largest number of subagent transcripts whose time spans overlap.

## 2. Read the numbers
| Look at | Suggests |
|---|---|
| A file in *Files read by 2+ agents* | duplicated context → hand the agent the conclusion, or preload the file once (skills / prompt) |
| An agent with >25% of input tokens | an overloaded role → split it, or narrow what it reads |
| Low cache hit (<70%) on a long run | the prefix keeps changing → stable instructions first, volatile data last |
| High cache write on many short subagents | spawn overhead dominates → fewer, larger delegations |
| Peak concurrency high and rate-limit errors / cost spikes | lower parallelism (fewer parallel `researcher` / `implementer` runs) |
| Many retries of the same tool or check | a broken handoff or a missing fact in the spec / plan |
| Opus on a checklist role (verifier, reviewer) | try Sonnet for that role, compare the next run |

## 3. Decide
Write 1–3 concrete actions, each naming the file it changes (an agent in `.claude/agents/`, a
skill, the spec template). "Be more efficient" is not an action. No change needed is a valid result.

## 4. Record
Append one row to [docs/retros/ledger.md](../../../docs/retros/ledger.md) (never edit old rows):

```
| YYYY-MM-DD | <feature / spec> | <session id, first 8> | <active min> | <subagents> / peak <n> | <input+cache k> | <output k> | <cache hit %> | <actions, short> |
```

Show the report and the new ledger row to the user. Don't commit.
