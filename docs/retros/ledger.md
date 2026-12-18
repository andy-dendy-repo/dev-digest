# Workflow retro ledger

One row per full SDD pipeline run, appended by the [workflow-retro](../../.claude/skills/workflow-retro/SKILL.md)
skill (`--deep` numbers). Compare rows to see whether a change to an agent, skill or spec template
made the next run cheaper, faster or more reliable. Append only.

Tokens: *input* = input + cache write + cache read, across the main session and every subagent.

| Date | Feature / spec | Session | Active (min) | Subagents / peak | Input (k) | Output (k) | Cache hit | Actions |
|---|---|---|---|---|---|---|---|---|
| 2026-12-18 | L07 lab: SPEC-03 Multi-Agent Review (A, PR #63) ∥ SPEC-04 Export to CI (B, PR #62), two parallel autonomous sessions | 44a34c85 + 9ec336b1 | 190 + 95 (wall-clock 253: 16:42→20:55 UTC; overlap 242; human review 0) | 88 + 78 / peak 50 | 252,497 | 1,903 | 94% | ≈$170 est. (A $88, B $82). pr-self-review Opus reviewers ≈ half of each run ($46 A, $41 B; B ran it twice after the rebase) → run reviewer briefs on Sonnet in `.claude/skills/pr-self-review/references/briefs.md`, and review only the post-rebase delta when the rebase is conflict-free. Rebase B on A: 8 files / 4 commits conflicted, all shared-additive (migration journal+snapshot → B's 0017 regenerated as 0018, nav.ts, 2× INSIGHTS, 3 docs READMEs) + 2 numbering clashes (server ADR 0001, e2e flow 15) → reserve migration/ADR/flow numbers per session in LAB.md. Re-runs after rebase: 1 full check + e2e pass, 1 self-review. |
