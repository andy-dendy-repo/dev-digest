# Workflow retro ledger

One row per full SDD pipeline run, appended by the [workflow-retro](../../.claude/skills/workflow-retro/SKILL.md)
skill (`--deep` numbers). Compare rows to see whether a change to an agent, skill or spec template
made the next run cheaper, faster or more reliable. Append only.

Tokens: *input* = input + cache write + cache read, across the main session and every subagent.

| Date | Feature / spec | Session | Active (min) | Subagents / peak | Input (k) | Output (k) | Cache hit | Actions |
|---|---|---|---|---|---|---|---|---|
