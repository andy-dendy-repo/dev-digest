# specs/ — cross-module

**Work to be done.** One spec per feature, written before implementation and read by
Claude before building. Current behaviour belongs in `../docs/`, not here.

**This folder holds only specs that touch more than one product module** (`client`, `server`,
`reviewer-core`, `mcp`). A spec local to one module lives in `<module>/specs/`. e2e flows and other
tests don't make a feature cross-module, and `e2e/specs/` is not a spec folder: it holds e2e flows. This README is the single source of the template; the module
READMEs link here.

## Flow
```
idea / design → spec-creator → spec (Status: draft) → you answer its questions → you set Status: approved
  → implementation-planner → <name>.plan.md → implementer … → you set Status: implemented
```
Agents: [.claude/agents/README.md](../.claude/agents/README.md).

## Naming and identity
- File: `<YYYY-MM-DD>-<feature-slug>.md` — creation date + feature name, e.g. `2026-12-09-pr-brief-card.md`.
  Its plan sits next to it as `<same name>.plan.md`.
- `Spec ID: SPEC-NN` — one sequence across `specs/` and every `<module>/specs/`; the next ID is the
  highest existing one + 1. There is no registry: an ID freed by deleting a spec can be issued again,
  so refer to a spec by its file path, and don't draft two specs in parallel.
- Milestone (see the Roadmap in the root README) goes in the header, not the file name.
- Specs written before this template (`M1-…` … `M4-…`, `refactor-architecture.md`) keep their old
  format and names.

## Status lifecycle
| Status | Set by | Meaning |
|---|---|---|
| `draft` | spec-creator | being written; may contain `[NEEDS CLARIFICATION]`; **not plannable** |
| `approved` | you | passes the review checklist below, no `[NEEDS CLARIFICATION]` left; implementation-planner may plan it |
| `implemented` | you, after merge | the code does what the ACs say; current behaviour is documented in `docs/` |
| `superseded` | whoever writes the replacement | replaced by the spec named in `Superseded by` |

## What belongs in a spec
**What and why, not how.** A spec may contain:
- Mermaid diagrams of workflows and of communication between modules and services;
- contracts at the level of route, contract name and fields (what data flows between whom);
- implementation constraints only when they are requirements themselves ("no LLM call on this path"),
  written as an AC or NFR with the reason.

It does not contain file paths, classes, code structure, libraries, DB schemas or implementation
steps — those are decided in the plan by implementation-planner.

## Unknowns: `[NEEDS CLARIFICATION]`
Anything not settled by the request, the design or the system is marked in place as
`[NEEDS CLARIFICATION: <question>]` and listed under *Open questions* — never replaced by a guess.
spec-creator walks six categories to find them: **Data & loading · Display & sorting · Interactions ·
State & persistence · Feedback · Edge cases** (a DevDigest checklist, not an SDD standard). A spec
with any marker left is not approved.

## Review before approving
- every AC describes one testable thing, with a clear condition and response;
- no ACs contradict each other;
- it describes behaviour, not an incidental implementation detail;
- non-goals are explicit;
- every `[NEEDS CLARIFICATION]` is closed.

## Acceptance criteria: EARS
EARS (Easy Approach to Requirements Syntax; Mavin, Wilkinson, Harwood, Novak — Rolls-Royce,
IEEE RE'09) separates the condition from the system's response. One requirement per line, one
observable response per requirement:

| Pattern | Form | Example |
|---|---|---|
| Ubiquitous | The system shall … | The system shall log every review run with its cost. |
| Event-driven | WHEN … the system shall … | WHEN the user opens a PR, the system shall show its findings grouped by severity. |
| State-driven | WHILE … the system shall … | WHILE a review run is in progress, the system shall show its live progress. |
| Unwanted behaviour | IF … THEN the system shall … | IF GitHub returns a rate-limit error, THEN the system shall show the reset time and a retry button. |
| Optional feature | WHERE … the system shall … | WHERE the repo index is enabled, the system shall add callers to the review context. |

Line format: `- [ ] AC-<n> (P1|P2|P3, <pattern>) — <sentence>`. P1 blocks release, P2 is expected,
P3 is nice to have. IDs are stable: every plan task maps to them (`T1 … → AC-1 → test`), and
plan-verifier checks the matrix AC → task → test → commit.

Inputs and provenance tags: `[reused: <feature>]` — an existing result is reused;
`[deterministic: <module>]` — code computes the fact, no LLM; `[new: <n> LLM call(s)]` — a new model call.
Avoid "should", "may", "fast", "user-friendly" without a number, and several responses in one AC.

## Spec template
```markdown
# Spec: <Feature name>
Spec ID: SPEC-NN
Status: draft | approved | implemented | superseded
Milestone: <M5 | —>
Affected modules: server · client · reviewer-core · mcp
Supersedes: <link to the spec whose decision this replaces | —>
Design sources: <text brief, Figma links, screenshots, existing pages | —>

## Problem and user
Who has the problem, what it is, why it matters now.

## Goals / Non-goals
- Goal: …
- Non-goal: …

## User stories
- As a <user>, I want <capability>, so that <outcome>.

## Acceptance criteria (EARS)
- [ ] AC-1 (P1, event) — WHEN …, the system shall …

## Edge cases
- <case> → <expected behaviour, or the AC that covers it>

## Contracts & module interactions
Which modules talk, what data flows between them (route, contract name, fields), and a Mermaid
diagram when more than two modules are involved. No implementation detail.

## Design review
- Sources reviewed: …
- Gaps and missing states: …
- Corner cases: …
- UX proposals: P1 <what> — why — cost — status: proposed | accepted | rejected

## Non-functional requirements
Performance, limits, cost, security, accessibility, i18n — each with a number or a check.

## Inputs and provenance
- <input> — [reused: <feature>] | [deterministic: <module>] | [new: <n> LLM call(s)] — source of truth: <GitHub | clone | repo-intel | LLM | user | DB>
- <AC-n> — from: <request | design | roadmap | MCP | researcher | decided by user, date>

## Untrusted inputs
- <input controlled by someone else: diff, PR text, repo files, LLM output, user input> — risk — handling

## Open questions
- [NEEDS CLARIFICATION: <question>] — category: <one of the six> — options: a) … b) …
```
