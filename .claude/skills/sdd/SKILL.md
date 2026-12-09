---
name: sdd
description: Run the DevDigest Spec Driven Development pipeline end to end from one command. The main session calls the agents itself, in order — spec-creator → (you approve) → implementation-planner → (you approve) → per slice implementer → architecture-reviewer ⇄ implementer fix rounds until no verified blocker/major is left → plan-verifier ⇄ gap fixes → doc-writer → pr-self-review → PR on request. Takes a spec path, a free-text requirements prompt, design sources (screenshots, URLs, Figma, client/ pages), or any mix. Also continues a stopped run (`--from plan|build|verify|docs`).
argument-hint: "<spec path | requirements> [--design <path|url>…] [--from spec|plan|build|verify|docs] [--review-rounds N] [--verify-rounds N] [--no-docs]"
disable-model-invocation: true
---

# /sdd — Spec Driven Development, one command

You (the main session) are the orchestrator. You run every agent with the `Agent` tool
(`subagent_type` = the agent name), one step after another; there is no workflow script. Agents never
talk to the user: you relay their questions, save their artifacts, own git, and stop at every human gate.
The agents and their contracts are in [.claude/agents/README.md](../../agents/README.md); the spec format
is in [specs/README.md](../../../specs/README.md).

```
input ─► 1 Spec ─ G1 questions ─ G2 approve ─► 2 Plan ─ G3 approve ─► 3 Branch + commit spec/plan
      ─► 4 Build, per slice:
           [test-writer for [TDD] tasks] → implementer → commit
           → architecture-reviewer ⇄ implementer fix → commit     (≤ N rounds; same findings twice → G4)
      ─► 5 Verify: plan-verifier ⇄ implementer / test-writer → commit (≤ M rounds; code fixes re-reviewed)
      ─► 6 Docs: doc-writer → commit
      ─► 7 Finish: insights · pr-self-review · G5 push + PR?
   any stop ─► G4: you show the evidence, the user decides, you continue from that step
```

## Your job, and what is not your job
- **You don't write feature code, tests, specs, plans or docs yourself.** Code → implementer,
  tests → test-writer, spec → spec-creator, plan → implementation-planner, docs → doc-writer. The one
  hand edit you make: `Status: approved` in the spec after the user's explicit approval.
- **You own git**: branch, `git status` checks, commits. Agents never commit.
- **Keep context small.** From each report keep the status, files changed, findings/gaps and insight
  candidates; don't re-read the code the agents read. Pass paths to agents, not file contents.
- **One agent at a time.** Each step needs the previous step's result and commit: wait for the agent's
  report before the next call; never run two writing agents at once.
- Every agent prompt starts with `Spec: <path> · Plan: <path> · Branch: <name>` and says which tasks
  (T-IDs) and which git range the step covers.

## 0. Parse the input
`$ARGUMENTS` is free-form. Sort every piece into:
- **spec** — an existing `specs/*.md` or `<module>/specs/*.md` (not `*.plan.md`, not `e2e/specs/`);
- **plan** — an existing `*.plan.md` (its spec sits next to it);
- **design** — images, URLs, Figma links, `client/` paths or pages named as "looks like …"; screenshots
  pasted into the chat: describe them in words for the agents (they can't see the chat);
- **requirements** — all remaining text;
- flags: `--from`, `--review-rounds` (default 3), `--verify-rounds` (default 2), `--no-docs`.

Pick the start stage, unless `--from` says otherwise:

| What you have | Start at |
|---|---|
| requirements and/or design, no spec | 1 Spec (new) |
| spec `Status: draft` (+ optional requirements/design to fold in) | 1 Spec (fold in) |
| spec `approved`, no `<spec>.plan.md` | 2 Plan |
| spec `approved` + plan, no branch `feat/<slug>` | ask once "plan exists — build from it, or re-plan?" → 3 Branch |
| spec `approved` + plan, branch exists | 4 Build on that branch — find what's left (§4 *Continue*) |
| spec `implemented` / `superseded` | stop and say so |

Nothing usable (no spec, no requirements) → ask for a one-line feature description and stop.
At the start of `/sdd`, `git status` must be clean apart from this feature's spec and plan files —
otherwise ask the user to commit or stash first. The spec and plan stay uncommitted through stages 1–2
by design; stage 3 commits them.

## 1. Spec — spec-creator
1. Run `spec-creator` with the requirements text verbatim, every design source, and the spec path when
   folding in.
2. **G1 — blocking questions.** Phase 1 returns questions and writes nothing. Ask them with
   AskUserQuestion (≤ 4 per call; keep spec-creator's options, its recommendation first), then run
   spec-creator again with the answers. Repeat until it writes the spec.
3. It writes the spec with `Status: draft`. Relay every `[NEEDS CLARIFICATION]` and UX proposal the same
   way; fold the answers in through spec-creator.
4. **G2 — approval.** Show the spec path and a five-line summary (goal, AC count, non-goals, open items).
   Only on an explicit "approve", and only with no `[NEEDS CLARIFICATION]` left, set `Status: approved`.
   Never approve on silence or on your own judgment.

## 2. Plan — implementation-planner
1. Run `implementation-planner` with the approved spec path (and the design sources). Spec questions in
   its answer = a spec problem → back to stage 1 (fold in).
2. Save its text verbatim as `<spec>.plan.md` (a draft until G3; re-save on every revision).
3. **G3 — approval.** AskUserQuestion (≤ 4 questions per call, as many calls as needed) with the plan's
   *Questions for the user* and which *Recommendations* to accept (accepted ones change tasks → re-run the planner with the decisions,
   save again). Tell the user plainly: after approval `/sdd` commits on its own on `feat/<slug>` — spec,
   plan, every slice, every fix round, docs — and never pushes without G5. Then ask "approve the plan?".
   Slices run sequentially in this session whatever the execution mode says; a multi-agent plan with a
   branch per slice becomes stacked branches, built one after another.

## 3. Branch
- `git switch main` (the uncommitted spec and plan come along), then `git switch -c feat/<slug>`
  (`<slug>` from the spec file name). Never commit on `main`.
- Commit spec + plan: `docs(specs): <SPEC-ID> <title> — spec and plan`. This commit is **base**: the
  feature range is `base...HEAD` for every later step.
- Stacked branches: create the next branch from the previous one's head when its slices start.

## 4. Build — slice by slice
Slices = the plan's *PR slicing* with their task IDs and `[TDD]` marks (the final *Verify* task is not a
slice). For each slice `S`:

1. `sliceBase = git rev-parse HEAD`.
2. **TDD (only if the slice has `[TDD]` tasks).** `test-writer`: "write the failing tests first for
   tasks <T…> of slice <S>, derived from their ACs; they must fail now for the right reason". Not
   `done` → G4.
3. **Implement.** `implementer`: "implement slice <S> — <title>: tasks <T…>" (+ "failing tests for <T…>
   exist; make them pass, don't weaken them" + test-writer's *Needs from implementer*).
   Status not `done`, or a check red in its *Checks* → G4. A check reported `skipped (no Docker)` or
   not runnable is not red: collect it for the final report.
4. **Commit** (§Commit rule): `feat(<scope>): <slice title> (T1, T2)`.
5. **Architecture review loop** over `sliceBase...HEAD` (§Review loop). Clean → next slice.

### Review loop (the fix iterations after architecture review)
Round `r = 1…N` (N = `--review-rounds`, default 3):

1. **Review.** `architecture-reviewer`: "review `<from>...HEAD` (<what: slice S / gap fixes>), plan
   `<plan>` — check its *Architecture review hotspots*. A failing fitness function whose violating
   line is not in this range is *Pre-existing*." From round 2 on, add the previous round's blocking
   findings: "confirm each of these is resolved: [V1] … `path:line` …".
2. **Sort its report:**
   - **blocking** = *Verified* findings with severity `blocker` or `major` + failing fitness functions
     not listed as *Pre-existing* — minus findings the user waived (same rule + `path:line`);
   - **advisories** = *Verified* `minor` and all *Suspected* — collect for the PR, never loop on them;
   - *Pre-existing* and *Not checked* — collect for the final report, not your problem here.
3. **No blocking → done.** Tell the user in one line: "S2: architecture clean after r−1 fix round(s)".
4. **Stop and go to G4** when: `r > N`; or the blocking set (rule + `path:line`) is the same as, or a
   superset of, last round's (no progress); or the reviewer asks for clarification.
5. **Fix.** `implementer`: "architecture-review fix round r for <S>, tasks <T…> (already implemented).
   Fix only these, then rerun the module checks:" + each finding as
   `[V1] <title> · <severity> · <path:line> — Rule: … — Proposed fix: …` (+ each broken fitness
   function). Add: "a *Proposed fix* is the reviewer's proposal, not an order. If a fix needs something
   the plan doesn't allow (a file it doesn't name, another design, a contract change), stop and report
   Blocked with options." Not `done`, checks red, or Blocked → G4.
6. **Commit**: `refactor(<scope>): address architecture review of <S> (round r)` → next round.

## 5. Verify — plan-verifier ⇄ gap fixes
Round `r = 1…M` (M = `--verify-rounds`, default 2):

1. `plan-verifier`: "verify the whole plan (its final Verify task) and every AC of the spec, range
   `base...HEAD`; changes to the spec and plan files are expected" (stacked branch that isn't the last:
   only its tasks and the ACs they claim).
2. Sort its *Gaps* and *Weak tests*:
   - production code, with a task in the traceability matrix → **implementer**;
   - missing or weak test → **test-writer** (pass the mutation it names);
   - a `Human action`, an item no task covers, *Not planned* ACs → **human list** for the final report.
3. Nothing for the agents → done. `r > M` → G4.
4. `verifyBase = HEAD`. Run implementer for code gaps, then test-writer for test gaps. Test-writer's
   *Needs from implementer* → one more implementer call ("make only those changes; don't weaken the
   tests"). Test-writer's *Bugs found* → G4 (a bug in production code is a decision, not a test gap).
   Any agent not `done` → G4.
5. **Commit**: `fix(<scope>): close plan-verifier gaps (round r)`.
6. Production code changed → **Review loop** over `verifyBase...HEAD` before the next verify round.

## 6. Docs (skip with `--no-docs`; stacked branches: only on the last one)
`doc-writer`: "document the feature as implemented: how it works now, diagrams, an ADR for each plan
*Decision* worth one. Files the feature changed:" + `git diff --name-only base...HEAD` without the spec
and plan (doc-writer has no git). Not `done` → G4. Commit: `docs(<scope>): document <feature>`.

## Commit rule (after every step that writes)
1. `git rev-parse --abbrev-ref HEAD` is the feature branch; else stop (G4).
2. `git status --porcelain -uall` → changed paths. None → nothing to commit, continue.
3. Every changed path must be in the files the step's agents reported; `client/src/vendor/shared/**`
   counts as reported when the agent reported the matching `server/src/vendor/shared/**` file (rsync
   output). Any other path → G4 (show it; the user commits, stashes or reverts it). Never commit `.env*` (except `.env.example`), `*.pem`, `*.key`,
   `node_modules/`, `server/clones/`.
4. `git add -- <those paths>` and `git commit` with the message and the attribution trailer from your
   instructions. Never amend, rebase, push or use `--no-verify`.

Commit after every step, **before** the next review or verification: architecture-reviewer and
plan-verifier only see `git diff <base>...HEAD` plus untracked files — modified, uncommitted files are
invisible to them.

## G4. When a step stops
Show the stage, the reason, the findings with `path:line` and the agent's own words — don't paraphrase
evidence. AskUserQuestion with options that fit:
- **give guidance** → run the same agent again with it, commit, continue from that step;
- **change the plan** → implementation-planner with the conflict, save, commit the plan, re-approve
  (G3), continue;
- **waive** a finding → record finding + reason for the PR description, drop it from blocking in every
  later round, continue as if clean. Waivers live only in this session: after a restart, list them in
  the `/sdd` call or the continuing review will raise them again;
- **one more round** → raise the round limit by one for this loop;
- **stop here** → the branch keeps every commit; `/sdd <plan> --from …` continues later.

## Continue a stopped run (`/sdd <spec|plan>` on an existing branch)
A new session knows only git, so read the state from it:
- `base` = the commit that added the plan: oldest line of `git log --diff-filter=A --format=%H -- <plan>`;
- **built slices** = slices whose `feat(<scope>): … (T…)` commit is in `git log base..HEAD`;
- the last built slice's review result is not in git → run the **Review loop** over
  `<its feat commit>^...HEAD` once before anything else (read-only when clean);
- then the remaining slices, verify, docs — or the stage `--from` names.

## 7. Finish
1. Show: slices done and fix rounds per slice, the verification table (Met / Partial / Not met / Not
   verifiable / Not planned), the human list, advisories, checks that couldn't run, waivers, doc pages and
   doc-writer's *Suggested edits* (offer to apply them), `git log --oneline base..HEAD`.
2. Insights wrap-up from the agents' *Insight candidates* ([engineering-insights](../engineering-insights/SKILL.md),
   mode `wrap-up`) — you write `INSIGHTS.md`, not the agents — commit `docs(insights): <feature> lessons`.
3. Run [pr-self-review](../pr-self-review/SKILL.md). A critical finding → G4 with it.
4. **G5.** Ask "push `feat/<slug>` and open a PR?". Only on yes: push and `gh pr create` (`gh` via
   `direnv exec .`); body = spec link, ACs → verification status, advisories, waivers, human list.
   Stacked branches: one PR per branch, based on the previous one. Never merge. After the merge the user
   sets the spec to `Status: implemented`.
5. Suggest `/workflow-retro` if the run was long or expensive.

## Rules
- The user, never you, approves the spec (G2) and the plan (G3), and decides to push (G5).
- One spec in flight at a time.
- `/sdd` commits on the feature branch on its own (stated at G3); never on `main`, never pushes or merges
  without G5.
- Agent definitions load at session start: if `.claude/agents/` changed in this session, ask for a
  restart before running agents.
