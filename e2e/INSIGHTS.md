# INSIGHTS — e2e/

Non-obvious lessons for this module, read before non-trivial work here.
**Append-only:** add entries at the end of a section; never rewrite or delete (corrections → `Supersedes "<title>" (<date>): …`).
Entry format: `- **YYYY-MM-DD — <title>.** <Do/avoid X> when <context>, because <why>. (\`path\`)`
Record with `/engineering-insights` (capture · wrap-up · review). Rules belong in `AGENTS.md`, design in `docs/`.

## What Works
<!-- Approaches and solutions that proved themselves. -->
- **2026-12-01 — Assert counts and order with one `eval` returning a delimited string.** `find role img … --name X` fails when several elements share the name (two `Has findings` dots); `eval` that returns e.g. `dots:2` or `pnpm-lock.yaml|groups:0` plus `assert.stdoutIncludes` checks several facts in one step (`12-pr-smart-diff.flow.json`).

## What Doesn't Work
<!-- Dead ends and antipatterns — always with WHY. Most-skipped, most valuable. -->
- **2026-12-10 — Adding a flow can push the hermetic lane over the API's global rate limit (120 requests/min, off only under `NODE_ENV=test`).** Flows 01–13 already use about 113; the 429s show up only as a missing `wait --text`. Flow 14 starts with `wait 25000` as a stopgap; the lasting fix is to raise or disable the limit for the e2e API. (`server/src/app.ts`, `scripts/e2e.sh`)

## Codebase Patterns
<!-- Non-default conventions and architecture decisions. -->

## Tool & Library Notes
<!-- Dependency quirks, with library + version. -->
- **2026-11-21 — `wait --text` matches the RENDERED text, after CSS `text-transform`.** Assert uppercased headers as shown (`COST`, `FINDINGS`, `2 FINDINGS IN THIS RUN`), because agent-browser 0.43 does not find `Cost` when CSS renders it as `COST` (verified on a static page). (`e2e/specs/02-repo-pulls-detail.flow.json`)
- **2026-11-21 — agent-browser ignores `e2e/agent-browser.json` unless selected.** Run with `AGENT_BROWSER_CONFIG=$PWD/agent-browser.json`, because 0.43 treats auto-discovered project config as untrusted and warns "ignoring 1 unsupported settings". (`e2e/agent-browser.json`)
- **2026-11-21 — `npm i -g agent-browser` fails with EACCES on Homebrew Node.** Install to a user prefix (`npm i -g --prefix ~/.npm-global agent-browser`) and set `AGENT_BROWSER_BIN=~/.npm-global/bin/agent-browser` (plus PATH for `scripts/e2e.sh`), instead of using sudo. (`e2e/run.ts`)
- **2026-11-28 — agent-browser 0.45 `record start` needs a full ffmpeg on PATH (`brew install ffmpeg`).** Playwright's bundled `ffmpeg-mac` builds lack the encoders `record` uses (VP8 for .webm, libx264 for .mp4; build 1013 has only VP9, 1011 only VP8) and fail with `ffmpeg write failed: Broken pipe`. Only matters for demo recordings; flows don't record. (`~/Library/Caches/ms-playwright/ffmpeg-*`)
- **2026-11-28 — With a modal open, `find role button … --name X` can hit the page button behind it.** `--name` is a case-insensitive substring match, so a modal button that repeats a page button's name ("Create skill") is ambiguous. In an interactive agent-browser session, click the LAST matching ref from `snapshot -i`; for `window.confirm`, start the click in the background, then `agent-browser dialog accept`. Neither works in a flow: `run.ts` runs commands one by one and has no ref or dialog support, so design flows to avoid the clash (flow 10 cancels the modal instead of submitting it). (`e2e/run.ts`)

## Recurring Errors & Fixes
<!-- Exact error message → fix. -->
- **2026-11-21 — Wait for a row's text before `find text … click`.** Add `wait --text <row title>` after `wait --url /pulls`, because the URL changes before the PR list fetch renders (the API first tries a GitHub sync, ~250 ms) and `find` fails immediately: `No element found by text`. (`e2e/specs/04-pr-findings.flow.json`, `05-pr-diff.flow.json`)
- **2026-12-18 — `find text <title> click` → `No element found` on a row whose whole box is a link.** When the title is one text node inside a link with more text (`#485Cache tenant limits… 3 agents …`), use `find role link click --name "<title>"` (substring match). `wait --text` on the same title still passes. (`e2e/specs/15-multi-agent-review.flow.json`)

## Session Notes
<!-- ### YYYY-MM-DD — <task>, then 2–4 lines. -->
### 2026-11-21 — M1 run cost badge
Added a `wait --text "Cost"` step (PR list COST column) to `02-repo-pulls-detail.flow.json`. Flow not run in this session.
### 2026-11-21 — M1 severity filter / findings preview
First real run of the suite on this machine: fixed flow 02's `Cost` → `COST` (broken since the cost-badge commit, never run), added FINDINGS column + preview steps, and fixed the row-click race in flows 04/05. `npm run e2e:hermetic`: 7/7 pass.
### 2026-11-28 — M2 conventions flow 10
Added `10-conventions.flow.json` (sidebar → Conventions → `1 of 3 accepted` → skill modal → Cancel) over seeded candidates; `./scripts/e2e.sh`: 10/10 pass.
### 2026-12-01 — M3 Smart Diff flow
Added `12-pr-smart-diff` on seeded PR #484 (group order, folded boilerplate, `● 2`, dots, inline findings, Original order); filled README rows 08/09.
### 2026-12-09 — SPEC-01 Project Context flow 13
Added `13-project-context.flow.json` (sidebar → Project Context → agent Context tab); type-checked but not run because `agent-browser` was not installed. Its `find role button click --name Context` may also match the sidebar item; check on first run.
### 2026-12-10 — SPEC-02 PR Brief flow 14
Flow 14 uses the seeded brief of PR #482 (no model call): Overview blocks, grid 1 column at 900 px and 2 at 1000 px, Review focus click → Files changed with the file outlined, focused and the line in view, Back to Overview, the not-in-diff notice, and `Generate brief` on #483.
### 2026-12-18 — Multi-Agent Review flow 15
Added `15-multi-agent-review.flow.json` on the seeded PR #485 run (columns order, 3 groups → 2 with Show only conflicts, Tabs, Configure form disabled). Hermetic run on alternate ports: 15/15.

## Open Questions
<!-- Unresolved or unverified items. -->
