---
name: sdd
description: Run the DevDigest Spec Driven Development pipeline end to end from one command — spec-creator → (you approve) → implementation-planner → (you approve) → a Workflow that implements slice by slice, loops architecture-reviewer ⇄ implementer until no blocker/major is left, runs plan-verifier ⇄ gap fixes, writes docs — then pr-self-review and a PR on request. Takes a spec path, a free-text requirements prompt, design sources (screenshots, URLs, client/ pages), or any mix. Also continues a stopped run (`--from plan|build|verify|docs`).
argument-hint: "<spec path | requirements> [--design <path|url>…] [--from spec|plan|build|verify|docs] [--review-rounds N] [--verify-rounds N] [--no-docs]"
disable-model-invocation: true
---

# /sdd — Spec Driven Development, one command

You (the main session) are the orchestrator. Agents never talk to the user: you relay their questions,
save their artifacts, own git, and stop at every human gate. The agents and their rules are in
[.claude/agents/README.md](../../agents/README.md); the spec format is in [specs/README.md](../../../specs/README.md).

```
input ─► 1 Spec ──G1 questions──G2 approve──► 2 Plan ──G3 approve + mode + commits──► 3 Branch
      ─► 4 Build workflow (.claude/workflows/sdd-build.js, runs on its own)
           preflight: right branch, clean tree, live HEAD
           per slice: [test-writer TDD] → implementer → commit
                      → architecture-reviewer ⇄ implementer fix → commit   (≤ N rounds, stall → stop)
           then:      plan-verifier ⇄ implementer / test-writer gap fixes  (≤ M rounds; code fixes re-reviewed)
           then:      doc-writer → commit
      ─► G4 decision (only if the workflow stopped) → a new run ─► 5 Finish: insights · pr-self-review · G5 PR?
```

## 0. Parse the input
`$ARGUMENTS` is free-form. Sort every piece into:
- **spec** — an existing `specs/*.md` or `<module>/specs/*.md` (not `*.plan.md`, not `e2e/specs/`);
- **plan** — an existing `*.plan.md` (implies its spec next to it);
- **design** — images, URLs, Figma links, `client/` paths or pages named as "looks like …";
- **requirements** — all remaining text;
- flags: `--from`, `--review-rounds` (default 3), `--verify-rounds` (default 2), `--no-docs`.

Pick the start stage, unless `--from` says otherwise:

| What you have | Start at |
|---|---|
| requirements and/or design, no spec | 1 Spec (new) |
| spec with `Status: draft` (+ optional requirements/design to fold in) | 1 Spec (fold in) |
| spec `approved`, no `<spec>.plan.md` | 2 Plan |
| spec `approved` + plan, branch `feat/<slug>` doesn't exist | 3 Branch → 4 Build (ask once: "plan exists — build from it, or re-plan?") |
| spec `approved` + plan, branch exists | 4 Build on that branch — find what's left (below) |
| spec `implemented` / `superseded` | stop and say so |

Nothing usable (no spec, no requirements) → ask for a one-line feature description and stop.
Before any stage, check `git status`: a dirty tree → ask the user to commit or stash first (the workflow
refuses to start on a dirty tree).

## 1. Spec — spec-creator
1. Run `spec-creator` with the requirements text verbatim, every design source (paths/URLs as given;
   describe screenshots the user pasted), and the spec path when folding in.
2. **G1 — blocking questions.** Phase 1 returns questions and writes nothing. Ask them with
   AskUserQuestion (≤ 4 per call, keep spec-creator's options and its recommendation first), then run
   spec-creator again with the answers. Repeat until it writes the spec.
3. It writes `specs/` or `<module>/specs/<date>-<slug>.md` with `Status: draft`. Relay every
   `[NEEDS CLARIFICATION]` and its *UX proposals* the same way; fold answers in through spec-creator.
4. **G2 — approval.** Show the spec path and a five-line summary (goal, AC count, non-goals, open
   items). Only the user approves. On an explicit "approve" — and only when no `[NEEDS CLARIFICATION]`
   is left — you set `Status: approved` (the one spec edit you make yourself; see Rules). Never approve
   on silence or on your own judgment.

## 2. Plan — implementation-planner
1. Run `implementation-planner` with the approved spec path. If it returns spec questions, that is a
   spec problem: go back to stage 1 (fold in), not forward.
2. Save its text verbatim as `<spec>.plan.md` **as a draft for the user to read**. The planner's own
   prompt says the caller saves after approval; saving earlier is fine because nothing builds from the
   plan before G3, and you re-save on every revision.
3. **G3 — approval.** One AskUserQuestion call with:
   - the plan's *Questions for the user* (Q1 is the execution mode) and which *Recommendations* to
     accept — accepted ones change tasks, so re-run the planner with the decisions and save again;
   - **branching**: one branch `feat/<slug>` and one PR (default), or — when the plan's *PR slicing*
     names a branch per slice — stacked branches, one workflow run and one PR each;
   - a plain statement, not a question: approving means `/sdd` commits on its own on the feature
     branch(es) — the spec and plan, every slice, every fix round, docs — and never pushes without G5.
   Then ask "approve the plan?". Execution mode: the workflow runs slices **sequentially** either way;
   multi-agent becomes stacked branches, built one after another.

## 3. Branch (only when the branch doesn't exist yet)
- On `main` → `git switch -c feat/<slug>` (`<slug>` from the spec file name). Never work on `main`.
- Commit the spec and the plan together: `docs(specs): SPEC-NN <title> — spec and plan`.
- Stacked branches: create only the first branch now; each next one is cut from the previous branch's
  head when its run starts.

## 4. Build — the workflow
**Find the inputs from git, every time** (a new session knows nothing else):
- `base` = the commit that added the plan: oldest line of `git log --diff-filter=A --format=%H -- <plan>`.
  It is the start of the feature range for every run and every stacked branch.
- **remaining slices** = the plan's slices from *PR slicing* with their task IDs and `[TDD]` marks
  (the final *Verify* task is not a slice), minus those whose `feat(<scope>): <title> (T…)` commit is in
  `git log base..HEAD`. On a stacked branch: only that branch's slices.
- `from`: `build` while slices remain, else `verify` (or what the user chose at G4).

Then call:
```
Workflow({
  scriptPath: "<repo root>/.claude/workflows/sdd-build.js",
  args: {
    spec, plan, branch, base, scope: "<conventional-commit scope, e.g. client or the slug>",
    slices: [{ id: "S1", title: "…", tasks: ["T1","T2"], tdd: ["T2"] }, …],   // remaining only
    from: "build" | "verify" | "docs",
    verifyTasks: ["T1","T2"],          // stacked branch that isn't the last: its tasks only; omit otherwise
    maxReviewRounds: 3, maxVerifyRounds: 2,
    docs: true,                        // stacked branches: true only on the last one
    coAuthor: "<the commit trailer line from your attribution instructions>"
  }
})
```
Invoking `/sdd` is the user's opt-in to this workflow. Tell the user it is running, its runId, that they
can watch it in `/workflows`, and **not to edit the working tree until it finishes** (a commit step
that sees files no agent reported stops the run). Don't poll; wait for the notification. A typical run
is 4–5 agents per slice (incl. two cheap git steps) plus 3 per fix round, so it can pass the session's
workflow-size guideline.

**What the loop does** (so you can explain a stop):
- preflight reads the live branch, HEAD and `git status`; review ranges start at that HEAD, so a new
  run never re-reviews earlier slices;
- after every implementer/test-writer step the workflow's git step commits exactly the files those
  agents reported (agents never commit); unexpected or secret-looking paths stop the run;
- architecture-reviewer runs per slice. **Verified blocker/major** findings and fitness functions that
  this range broke go back to implementer as a fix round; minor/*Suspected* findings become
  advisories, pre-existing failures and checks that couldn't run are reported, none of them is looped
  on. It stops after `maxReviewRounds`, when a round brings back the same findings (no progress), when
  implementer is not `done` or leaves checks red, or when a fix needs a plan change;
- plan-verifier: gaps with a task go to implementer (code) or test-writer (tests; what the new tests
  need from production code goes back to implementer); gaps with no task or a human owner are
  reported; Not planned ACs are rows, not gaps. Code fixes get their own architecture review.

## G4. When the workflow stops with `needs_human`
Show `stage`, the reason, the findings (with `path:line`) and the last agent report — don't paraphrase
evidence. Ask with options that fit the stage:
- **give guidance** → run the one agent yourself with it (e.g. implementer with the chosen fix), commit
  its files on the branch, then start a **new run**;
- **change the plan** → implementation-planner with the conflict, save, commit the plan, re-approve
  (G3), new run;
- **waive** a finding → record it (finding + reason) for the PR description, new run (the next run's
  ranges start after the current HEAD, so the waived code isn't reviewed again);
- **leftover files** (stage `commit`) → show them; the user commits, stashes or reverts, new run;
- **stop here** — the branch keeps every commit made so far.

A new run = a new `Workflow` call with the inputs found again as in §4. **Don't resume** after a
decision: resume replays unchanged steps from cache, so the same stop would come back. Use
`Workflow({ scriptPath, resumeFromRunId, args })` with the same args only when the run died
(an agent died, the session ended, the user killed it).

## 5. Finish
1. Show: slices done, review rounds per slice, the verification table (Met / Partial / Not met / Not
   verifiable / Not planned), human gaps, advisories, checks that couldn't run, waivers, doc pages and
   doc-writer's *Suggested edits* (README, AGENTS.md… — offer to apply them), and
   `git log --oneline <base>..HEAD`.
2. Do the insights wrap-up with the workflow's `insights` (engineering-insights, mode `wrap-up`) —
   you write `INSIGHTS.md`, not the agents — then commit it: `docs(insights): <feature> lessons`.
3. Run the `pr-self-review` skill. A critical finding → back to G4 with it.
4. **G5.** Ask: "push `feat/<slug>` and open a PR?" Only on yes: push and `gh pr create` (gh via
   `direnv exec .`), PR body = spec link, ACs → verification status, advisories, waivers.
   Stacked branches: one PR per branch, each based on the previous branch. Never merge. After the merge
   the user sets the spec to `Status: implemented`.
5. Suggest `/workflow-retro` if the run was long or expensive.

## Rules
- The user, never you, approves the spec (G2) and the plan (G3), and opens the PR (G5).
- One spec in flight at a time (SPEC-NN has no registry).
- Don't edit agents' artifacts by hand: spec changes go through spec-creator, plan changes through
  implementation-planner, code through implementer/test-writer. **One exception:** setting
  `Status: approved` after the user's explicit approval (specs/README.md: "Set by: you").
- `/sdd` commits on the feature branch on its own (stated at G3) and never pushes, merges or works on
  `main`.
- Agent files load at session start: if `.claude/agents/` changed in this session, ask for a restart first.
