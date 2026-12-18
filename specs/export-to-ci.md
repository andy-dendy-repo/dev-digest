# Spec: Export to CI
Spec ID: SPEC-04
Status: approved
Milestone: M6
Affected modules: server · client · agent-runner · shared contracts (`eval-ci`)
Supersedes: —
Design sources: lab brief "Feature B — Export to CI", "Mockup corrections", "Workflow security",
"B's end-to-end flow" (LAB.md, 2026-12-18); mockups 06 (agent CI tab), 07 (wizard Target),
08 (wizard Preview), 09 (wizard Configure), 10 (wizard Install); product-owner decisions 1–14 in the
request of 2026-12-18; existing client UI (agent page tabs, Pull Requests list, `ci` message catalog,
`ExportWizardSteps` step indicator); agent-runner README "What the workflow must guarantee".

## Problem and user
A DevDigest user tunes a review agent (prompt, skills, model, gate) in the studio, but the agent
only runs when someone presses "Run Review" in a studio on localhost. Teams want the same agent to
review every pull request automatically and to block merging when it finds a CRITICAL issue. The
CI runner (`agent-runner`) already exists, but there is no way to ship an agent to a repository,
no generated workflow that is safe to run on pull requests, and no way to see what the agent did
in CI. Because the studio runs on localhost, GitHub cannot push results to it: the studio has to
pull them, and it must not trust what it pulls.

## Goals / Non-goals
- Goal: from the agent page, export one agent to one GitHub repository as a pull request that adds
  a hardened GitHub Actions workflow, the agent manifest, its skills and the bundled runner.
- Goal: the generated workflow is safe by construction: `pull_request` only, least-privilege
  token, pinned actions, gate and runner taken from the base commit, skipped for forks, secrets only
  from Actions secrets.
- Goal: the agent's `Fail CI on` setting decides whether the check fails, so a required status
  check `devdigest-review` blocks merging.
- Goal: the studio pulls CI results through the GitHub Actions API with its own token, verifies
  each artifact against GitHub's own record of the run, and shows verified runs on a global
  CI Runs page and on the agent's CI tab.
- Non-goal: webhooks or any push-based ingest (the studio is on localhost).
- Non-goal: storing, accepting or displaying any secret value (the studio only checks whether
  `OPENROUTER_API_KEY` exists).
- Non-goal: CircleCI, Jenkins and Generic CLI generators (shown disabled, "coming soon").
- Non-goal: Multi-Agent Review, memory features, eval features, Agent Performance, Onboarding Tour
  (other sidebar items in the mockups); changes to the PR page or the review pipeline.
- Non-goal: storing individual CI findings (title, file, line) in the studio; CI runs carry counts only.
- Non-goal: uninstalling an installation, deleting the workflow from a repository, or exporting
  more than one agent to the same repository.
- Non-goal: filters, pagination and auto-refresh on the CI Runs page (the catalog strings for them
  stay unused).
- Non-goal: changing how the runner reviews (it does not read `memory.jsonl`; see AC-27).

## User stories
- As an agent author, I want to export my agent to a repository as a pull request, so that the
  repository owner can review exactly what will run before merging it.
- As an agent author, I want to see and edit the generated workflow before it is committed, so
  that it fits my repository.
- As a repository owner, I want the workflow to be safe on untrusted pull requests, so that a PR
  can't steal secrets, weaken the gate or replace the runner.
- As a team lead, I want a CRITICAL finding to fail the `devdigest-review` check, so that a
  required status check blocks the merge.
- As an agent author, I want to see every CI run of my agents with verdict, findings, cost and a
  link to the job, so that I know the agent works in CI and what it costs.

## Acceptance criteria (EARS)

### Agent page — CI tab (mockup 06)
- [ ] AC-1 (P1, event) — WHEN the user opens the agent page with the CI tab selected, the system shall show a "CI deployment" section listing every installation of this agent.
- [ ] AC-2 (P1, ubiquitous) — The agent page shall offer a "CI" tab next to the existing tabs, selectable through the same URL tab parameter as the other tabs.
- [ ] AC-3 (P1, ubiquitous) — Each installation row shall show the repository (`owner/name`), the target label "GitHub Actions", the workflow version, the status of the latest ingested CI run for that repository (or "No runs yet"), and the relative time of that run (or of the installation when there is no run).
- [ ] AC-4 (P2, ubiquitous) — WHERE an installation has a pull-request URL, its row shall link to that pull request on GitHub.
- [ ] AC-5 (P2, state) — WHILE the agent has at least one installation, the section header shall show an "Active in N repos" badge where N is the number of installations of the agent.
- [ ] AC-6 (P1, event) — WHEN the user clicks "Add to CI" or the dashed "Add repository" row, the system shall open the Export to CI wizard at the Target step.
- [ ] AC-7 (P1, state) — WHILE the agent has no installation, the section shall show an empty state with a short explanation and the "Add to CI" action.
- [ ] AC-8 (P1, ubiquitous) — The CI tab shall show a "Fail CI on" select with the options never · critical · warning · any, set to the agent's current value.
- [ ] AC-9 (P1, event) — WHEN the user changes "Fail CI on", the system shall save the new value through the existing agent update endpoint.
- [ ] AC-10 (P2, ubiquitous) — The "Fail CI on" control shall carry a hint that a changed value reaches a repository only after "Update CI config".
- [ ] AC-11 (P1, event) — WHEN the user clicks "Update CI config", the system shall re-export the agent to every one of its installations, each with the installation's stored post-as and trigger settings.
- [ ] AC-12 (P1, event) — WHEN "Update CI config" finishes, the system shall show, per repository, either the pull-request link or the error message.
- [ ] AC-13 (P2, state) — WHILE the agent has no installation or an update is in progress, the "Update CI config" button shall be disabled.
- [ ] AC-14 (P2, ubiquitous) — The CI tab shall show the agent's 10 most recent CI runs, newest first, each with repository, PR number, verdict, findings counts, relative time and a "View job" link.
- [ ] AC-15 (P2, state) — WHILE the CI tab data is loading, the system shall show skeleton rows.
- [ ] AC-16 (P1, unwanted) — IF loading the CI tab data fails, THEN the system shall show an error state with a retry action.

### Export to CI wizard — shell and Target (mockup 07)
- [ ] AC-17 (P1, ubiquitous) — The wizard shall be a modal titled "Export to CI" with the subtitle "Run <agent name> automatically on pull requests" and four steps Target → Preview → Configure → Install shown by the existing step indicator (done steps checked, current step highlighted).
- [ ] AC-18 (P1, ubiquitous) — The Target step shall show GitHub Actions selected and marked "recommended", and CircleCI, Jenkins and Generic CLI as disabled cards labelled "coming soon" that cannot be selected.
- [ ] AC-19 (P1, ubiquitous) — The Target step shall show a "Target repository" input that accepts free text and offers the studio's imported repositories (`owner/name`) as suggestions.
- [ ] AC-20 (P1, state) — WHILE the repository value does not match `owner/name` (letters, digits, `-`, `_`, `.`; exactly one `/`), the Target step's Continue button shall be disabled.
- [ ] AC-21 (P2, event) — WHEN the user clicks Back on any step after Target, the system shall return to the previous step with all earlier choices and file edits kept.
- [ ] AC-22 (P2, event) — WHEN the user closes the wizard, the system shall discard its choices and edits without contacting GitHub.

### Wizard — Preview (mockup 08, corrected)
- [ ] AC-23 (P1, event) — WHEN the user enters the Preview step, the system shall request the generated files for the chosen repository and show them as a list in this order: the agent manifest `.devdigest/agents/<agent-slug>.yaml`, one `.devdigest/skills/<skill-slug>.md` per attached skill, `.devdigest/memory.jsonl`, `.devdigest/runner/index.js`, `.devdigest/runner/package.json`, `.github/workflows/devdigest-review.yml`.
- [ ] AC-24 (P1, event) — WHEN the generated files arrive, the system shall select the workflow file and show its contents in the viewer.
- [ ] AC-25 (P1, ubiquitous) — The viewer shall let the user edit the workflow, the agent manifest and each skill file, and shall mark each of them "editable".
- [ ] AC-26 (P1, ubiquitous) — The viewer shall show `.devdigest/memory.jsonl` and `.devdigest/runner/package.json` read-only, and `.devdigest/runner/index.js` as "bundled, <N> KB" without its contents.
- [ ] AC-27 (P2, ubiquitous) — The memory file entry shall carry a note that the CI runner does not read it and that it is shipped for transparency only.
- [ ] AC-28 (P2, event) — WHEN the user clicks "Reset" on an edited file, the system shall restore that file's generated contents.
- [ ] AC-29 (P1, state) — WHILE the files are being generated or generation has failed, the Preview step's Continue button shall be disabled.
- [ ] AC-30 (P1, unwanted) — IF generation fails, THEN the Preview step shall show the server's error message and a retry action.

### Wizard — Configure (mockup 09, corrected)
- [ ] AC-31 (P1, ubiquitous) — The Configure step shall show trigger toggles `pull_request:opened` (on), `pull_request:synchronize` (on) and `pull_request:reopened` (off) by default.
- [ ] AC-32 (P1, state) — WHILE no trigger is on, the Configure step's Continue button shall be disabled.
- [ ] AC-33 (P1, ubiquitous) — The Configure step shall show a "Secrets expected" block with `OPENROUTER_API_KEY` and its status, shown as "ready" (set) · "not set" · "unknown", and `GITHUB_TOKEN` shown as "ready" (provided automatically by Actions). Wording follows the lab brief ("not set / ready").
- [ ] AC-34 (P1, state) — WHILE the `OPENROUTER_API_KEY` status is "not set" or "unknown", the secrets block shall show the hint `gh secret set OPENROUTER_API_KEY --repo <owner/name>` and say that the secret is set in the repository's Actions secrets.
- [ ] AC-35 (P1, ubiquitous) — The wizard shall contain no input that accepts a secret value.
- [ ] AC-36 (P1, ubiquitous) — The Configure step shall offer "Post results as": GitHub review (recommended, default) · PR comment · None (exit code only).
- [ ] AC-37 (P1, ubiquitous) — The Configure step shall show an info box: "Fail CI on: <agent's current value> — make `devdigest-review` a required status check in a branch ruleset to block merges."
- [ ] AC-38 (P2, state) — WHILE the workflow file has been edited in the Preview step, the trigger and post-as controls shall be disabled with a note that the edited workflow is shipped as written.

### Wizard — Install (mockup 10)
- [ ] AC-39 (P1, ubiquitous) — The Install step shall offer "Open a PR with these files" (recommended, default) with the text "DevDigest opens a PR in <owner/name> titled "Add DevDigest CI review" with the <count> generated files", and "Copy files as a zip".
- [ ] AC-40 (P1, event) — WHEN the user installs with "Open a PR", the system shall commit all files, including the user's edits, in one commit on the branch `devdigest/ci`, based on the repository's default branch as reported by GitHub.
- [ ] AC-41 (P1, event) — WHEN the commit succeeds and no open pull request from `devdigest/ci` exists, the system shall open a pull request titled "Add DevDigest CI review" from `devdigest/ci` into the default branch.
- [ ] AC-42 (P1, event) — WHEN the commit succeeds and an open pull request from `devdigest/ci` already exists, the system shall return that pull request's URL instead of opening another.
- [ ] AC-43 (P1, ubiquitous) — The export shall never write to the repository's default branch or any branch other than `devdigest/ci`.
- [ ] AC-44 (P1, event) — WHEN the pull request is opened or reused, the wizard shall show a success state with a link to it, and the CI tab shall list the installation.
- [ ] AC-45 (P1, event) — WHEN the user installs with "Copy files as a zip", the system shall download a zip archive named `devdigest-ci-<repo-name>.zip` that contains every file at its repository path, including the user's edits.
- [ ] AC-46 (P1, event) — WHEN either install action succeeds, the system shall create the agent's installation for that repository, or update it if one exists, with the repository's GitHub id, post-as, triggers, workflow version and pull-request URL (none for zip).
- [ ] AC-47 (P1, state) — WHILE an install request is in progress, the Install button shall be disabled.
- [ ] AC-48 (P1, unwanted) — IF GitHub rejects the commit with 403 or 404, or with 422 mentioning the workflow scope, THEN the system shall report an error saying the token needs permission to write workflow files (fine-grained: Contents and Workflows write; classic: `repo` and `workflow` scopes).
- [ ] AC-49 (P1, unwanted) — IF a different agent is already installed in the chosen repository, THEN the system shall refuse the export (preview and install) with an error naming the installed agent.
- [ ] AC-50 (P1, unwanted) — IF GitHub reports that the repository does not exist or the token can't read it, THEN the system shall refuse the install with an error naming the repository.

### Generated bundle — manifest, skills, memory, runner
- [ ] AC-51 (P1, ubiquitous) — The agent manifest shall contain the agent's name, provider `openrouter`, model, system prompt, the slugs of its enabled skills in their configured order, strategy, and `ci_fail_on` copied from the agent at export time, and shall pass the same strict `AgentManifest` validation the runner applies.
- [ ] AC-52 (P1, unwanted) — IF the agent's provider is not `openrouter`, THEN the system shall refuse the export with an error saying CI agents must use an OpenRouter model.
- [ ] AC-53 (P1, ubiquitous) — Each skill file shall contain the current content of one enabled attached skill, and its slug shall be the skill's name normalised to lowercase letters, digits, `.`, `_` and `-`.
- [ ] AC-54 (P1, unwanted) — IF two attached skills normalise to the same slug, THEN the system shall refuse the export with an error naming both skills.
- [ ] AC-55 (P1, ubiquitous) — The agent slug shall be the agent's name normalised the same way, fixed at the first install of a repository, and reused on every later export to that repository.
- [ ] AC-56 (P2, ubiquitous) — The memory file shall contain one JSON object per line for each memory entry of kind `learning` scoped to the chosen repository in the studio, and shall be empty when there are none or the repository is not imported.
- [ ] AC-57 (P1, ubiquitous) — The runner file shall be the built runner bundle read at export time, and the runner package file shall be exactly `{"type":"module"}`.
- [ ] AC-58 (P1, unwanted) — IF the built runner bundle is missing, THEN the system shall refuse the export with an error telling the user to run `pnpm build` in `agent-runner`.
- [ ] AC-59 (P1, unwanted) — IF an install or zip request carries an edited file whose path is not an editable generated path, THEN the system shall reject the request with a validation error naming the path.
- [ ] AC-60 (P1, unwanted) — IF an edited agent manifest fails strict `AgentManifest` validation or names a provider other than `openrouter`, THEN the system shall reject the request with the validation message.
- [ ] AC-61 (P1, ubiquitous) — No generated file shall contain a secret value; secrets appear only as `${{ secrets.OPENROUTER_API_KEY }}` and `${{ secrets.GITHUB_TOKEN }}` references in the workflow.

### Generated workflow (security properties)
- [ ] AC-62 (P1, ubiquitous) — The workflow shall trigger only on `pull_request` with exactly the chosen types, and shall never use `pull_request_target`.
- [ ] AC-63 (P1, ubiquitous) — The workflow shall declare `permissions: contents: read, pull-requests: write` and no other permission.
- [ ] AC-64 (P1, ubiquitous) — The workflow shall pin every action it uses (`actions/checkout`, `actions/setup-node`, `actions/upload-artifact`) to a full 40-character commit SHA followed by a version comment.
- [ ] AC-65 (P1, ubiquitous) — The workflow's single job shall have the id and name `devdigest-review`.
- [ ] AC-66 (P1, ubiquitous) — The job shall run only when `github.event.pull_request.head.repo.full_name == github.repository`, so fork PRs are skipped.
- [ ] AC-67 (P1, ubiquitous) — The job shall check out the pull request's base commit (`github.event.pull_request.base.sha`) into `.devdigest-base` without persisted credentials, and run the runner and its `.devdigest` directory from there.
- [ ] AC-68 (P1, ubiquitous) — The job shall not check out or execute any file from the pull request's head.
- [ ] AC-69 (P1, ubiquitous) — The runner step shall receive `OPENROUTER_API_KEY` from `secrets.OPENROUTER_API_KEY`, `GITHUB_TOKEN` from `secrets.GITHUB_TOKEN`, `DEVDIGEST_POST_AS` from the chosen post-as value, `DEVDIGEST_DIR` pointing at the base checkout's `.devdigest`, and `PR_NUMBER` from the event's pull-request number, all through `env`.
- [ ] AC-70 (P1, ubiquitous) — The workflow shall not interpolate any pull-request-controlled expression (title, body, head ref, labels) into a `run` script.
- [ ] AC-71 (P1, ubiquitous) — The workflow shall upload `devdigest-result.json` as the artifact `devdigest-result` with `if: always()` and `if-no-files-found: ignore`.
- [ ] AC-72 (P1, ubiquitous) — The workflow shall start with the comment `# devdigest-workflow-version: 1`.
- [ ] AC-73 (P2, ubiquitous) — The system shall generate byte-identical workflow text for identical inputs.

### Runner artifact identity
- [ ] AC-74 (P1, ubiquitous) — The runner shall write `repository` from `GITHUB_REPOSITORY`, `repository_id` from `GITHUB_REPOSITORY_ID`, `head_sha` from the event's `pull_request.head.sha` and `run_id` from `GITHUB_RUN_ID` into `devdigest-result.json`.
- [ ] AC-75 (P1, unwanted) — IF one of those values is unavailable, THEN the runner shall omit that field and still complete the review.
- [ ] AC-76 (P1, ubiquitous) — `CiResultArtifact` shall accept artifacts without the four identity fields, so artifacts written by older runners still parse.

### Ingest — authenticated pull
- [ ] AC-77 (P1, event) — WHEN the user triggers a refresh, the system shall, for every installation in the workspace (or of one agent when an agent is given), list the latest 50 completed `pull_request` runs of `devdigest-review.yml` through the GitHub Actions API with the studio's token.
- [ ] AC-78 (P1, ubiquitous) — The system shall skip any run whose GitHub run id is already recorded, without downloading its artifact.
- [ ] AC-79 (P2, ubiquitous) — The system shall ignore runs whose conclusion is `skipped` or `cancelled`, neither recording nor rejecting them.
- [ ] AC-80 (P1, event) — WHEN a run has a `devdigest-result` artifact, the system shall download it and accept it only if the archive is at most 1 MB, holds exactly one entry named `devdigest-result.json` of at most 256 KB uncompressed, and that entry parses as `CiResultArtifact`.
- [ ] AC-81 (P1, unwanted) — IF the artifact lacks `repository`, `repository_id`, `head_sha` or `run_id`, THEN the system shall reject the run with reason `missing_identity`.
- [ ] AC-82 (P1, unwanted) — IF the artifact's `repository` (case-insensitive) or `repository_id` differs from the installation's, THEN the system shall reject the run with reason `repository_mismatch`.
- [ ] AC-83 (P1, unwanted) — IF the workflow run has no associated pull request, or the artifact's `pr_number` differs from the run's first associated pull request number, THEN the system shall reject the run with reason `pr_mismatch`.
- [ ] AC-84 (P1, unwanted) — IF the artifact's `head_sha` or `run_id` differs from the workflow run's head SHA or id reported by GitHub, THEN the system shall reject the run with reason `run_mismatch`.
- [ ] AC-85 (P1, unwanted) — IF the artifact's `agent` differs from the name of the installation's agent, THEN the system shall reject the run with reason `agent_mismatch`.
- [ ] AC-86 (P1, unwanted) — IF the archive or its entry breaks the size, entry or schema rules of AC-80, the artifact has expired, or a run concluded `success` without a `devdigest-result` artifact, THEN the system shall reject the run with reason `invalid_artifact`.
- [ ] AC-87 (P1, ubiquitous) — The system shall never write a rejected run, and shall return each rejection with the repository, GitHub run id and reason.
- [ ] AC-88 (P1, event) — WHEN an artifact passes every check, the system shall record one CI run (agent, installation, repository, PR number, head SHA, GitHub run id, Actions URL, verdict, findings counts, cost, duration, ran-at) and one agent run with source `ci`.
- [ ] AC-89 (P1, ubiquitous) — The agent run of a CI run shall be linked to the studio's pull request when that repository and PR number are imported, and left unlinked otherwise.
- [ ] AC-90 (P1, event) — WHEN a run concluded `failure` and has no `devdigest-result` artifact, the system shall record it as a CI run with verdict `failed`, no findings counts and no cost (plus an agent run with source `ci` and status failed), taking repository and PR number from GitHub's run record.
- [ ] AC-91 (P1, ubiquitous) — The verdict of a CI run shall be `passed` when the run concluded `success`, `changes_requested` when it concluded `failure` with a valid artifact, and `failed` when it concluded `failure` without one.
- [ ] AC-92 (P1, ubiquitous) — Recording a CI run shall be idempotent on the GitHub run id: concurrent or repeated refreshes shall never create a second record for the same run.
- [ ] AC-93 (P1, event) — WHEN a refresh completes, the system shall return the number of ingested runs, the number of already-known runs, the rejected runs with reasons, and the installations whose GitHub calls failed with their error messages.
- [ ] AC-94 (P1, unwanted) — IF GitHub calls fail for one installation, THEN the system shall continue with the remaining installations.
- [ ] AC-95 (P2, event) — WHEN an installation's refresh completes without a GitHub error, the system shall store the time as the installation's last-ingested time.

### CI Runs page
- [ ] AC-96 (P1, ubiquitous) — The sidebar shall show a GLOBAL section with a "CI Runs" item that opens the CI Runs page.
- [ ] AC-97 (P1, ubiquitous) — The CI Runs page shall list the 100 most recent CI runs across the workspace, newest first, with columns repository, PR (`#n` linking to the PR on GitHub), agent, verdict (passed · changes requested · failed), findings (critical / warning / suggestion), cost, duration, ran at, and a "View job" link to the Actions run.
- [ ] AC-98 (P1, event) — WHEN the user clicks "Refresh", the system shall run the ingest for all installations and then reload the list.
- [ ] AC-99 (P1, event) — WHEN a refresh completes, the page shall show "<n> ingested · <m> rejected" and list each rejected run with repository, run id and a readable reason.
- [ ] AC-100 (P1, state) — WHILE a refresh is in progress, the Refresh button shall be disabled and read "Refreshing…".
- [ ] AC-101 (P1, state) — WHILE there are no CI runs, the page shall show the empty state "No CI runs yet" with the hint to export an agent to CI.
- [ ] AC-102 (P1, unwanted) — IF loading the list or the refresh fails, THEN the page shall show the error message and a retry action.
- [ ] AC-103 (P2, ubiquitous) — The page shall show "—" for a cost or duration that is unknown.
- [ ] AC-104 (P1, ubiquitous) — External links on the CI tab and the CI Runs page shall open only `https://github.com/` URLs, in a new tab without opener access.

## Edge cases
- The repository is not imported in the studio → export still works (repository identity comes from GitHub); memory file is empty (AC-56); CI agent runs are unlinked (AC-89).
- The repository's default branch is not `main` → the PR targets GitHub's default branch (AC-40).
- `devdigest/ci` already exists from an earlier export (open, merged or closed PR) → the new commit goes on top of it; an open PR is reused (AC-42), otherwise a new PR is opened (AC-41).
- Two installs of the same agent/repository in quick succession → the Install button is disabled while pending (AC-47); on the server, the installation is upserted per agent and repository (AC-46), and the PR is reused (AC-42).
- A second studio agent is exported to a repository that already has one → refused (AC-49), because the runner fails when `.devdigest/agents/` holds more than one manifest.
- The agent is renamed after the export → the manifest path keeps the first slug (AC-55); ingest rejects later runs with `agent_mismatch` until "Update CI config" ships the new name (AC-85, AC-11).
- The agent is deleted → its installations are deleted with it; its recorded CI runs stay and show the agent as "deleted agent".
- `Fail CI on` changed after export → no effect in CI until "Update CI config" (AC-10, AC-11).
- "Update CI config" regenerates every file from the agent's current state, so edits made in an
  earlier wizard session are replaced in the update PR; the repository owner sees this in the PR diff
  before merging. One installation failing (e.g. permissions) doesn't stop the others (AC-12).
- The agent has no enabled skills → no skill files; the manifest has an empty skill list.
- The agent's provider is OpenAI or Anthropic → export refused (AC-52).
- The runner bundle was never built → preview, install and zip refused with the build hint (AC-58).
- The token lacks the workflow permission → AC-48. The token can't read secrets → `OPENROUTER_API_KEY` status "unknown" (AC-33, AC-34).
- `OPENROUTER_API_KEY` not set in the repository → the workflow fails at runtime with the runner's "missing OPENROUTER_API_KEY" error; the run is ingested as `failed` (AC-90). The Configure step warns beforehand (AC-34).
- The user edits the workflow so the artifact is no longer uploaded, or renames the file → those runs are not found or are recorded as `failed`; the studio does not validate edited workflow text beyond file-path rules.
- Fork PR → job skipped (AC-66); the run concludes `skipped` and is ignored (AC-79).
- Workflow run with an empty pull-request association (e.g. GitHub omitted it) → rejected `pr_mismatch` (AC-83).
- The runner fails after writing the artifact (posting failed) → the run concluded `failure` with an artifact and shows `changes_requested` (AC-91). Known limit: in this case the verdict over-reports.
- More than 50 runs completed since the last refresh → only the latest 50 per installation are considered; older ones are never ingested (accepted limit).
- Artifact expired (retention passed) → rejected `invalid_artifact` (AC-86).
- Oversized or zip-bomb artifact, or one with extra entries → rejected `invalid_artifact` before inflating more than the cap (AC-80, AC-86).
- GitHub rate limit or timeout during refresh → that installation is listed with the error; the rest continue (AC-93, AC-94).
- Postgres down → routes return the standard server error; nothing is half-written for a run (CI run and agent run are written together).
- Very long file in the viewer (runner bundle) → never loaded into the viewer (AC-26).

## Contracts & module interactions
Shared contracts live in the `eval-ci` contract group (server copy, synced to the client copy).
All changes are additive except where marked.

| Contract | Change |
|---|---|
| `AgentManifest` | unchanged; the generator and the runner validate with it (strict) |
| `CiExportInput` | adds optional `files: [{ path, contents }]` (edited files); `post_as` unchanged; `triggers` restricted to values `opened · synchronize · reopened`, at least one (tightening — required because the values are written into YAML); `base` is not used by this feature |
| `CiFile` | adds optional `bundled` (true for the runner) and `size_bytes`; `contents` is empty for bundled files in a preview |
| `CiPreview` (new) | `files: CiFile[]`, `agent_slug`, `fail_on`, `secrets: [{ name, status: set · not_set · unknown · auto }]`, `workflow_version` |
| `CiInstallation` | adds `repo_github_id`, `post_as`, `triggers`, `agent_slug`, `workflow_version`, `pr_url`, `last_ingested_at`, `last_run` (`verdict`, `ran_at`) — optional/nullable |
| `CiExport` | unchanged shape (`installation`, `files`, `pr_url`) |
| `AgentCiOverview` (new) | `installations: CiInstallation[]`, `runs: CiRun[]` (latest 10), `active_repos` |
| `CiRun` | adds `agent_id`, `repo`, `head_sha`, `github_run_id`, `duration_ms`, `verdict` (`passed · changes_requested · failed`), `critical`, `warning`, `suggestion`, `pr_url`, `agent_run_id` — optional/nullable |
| `CiResultArtifact` | adds optional `repository`, `repository_id`, `head_sha`, `run_id` |
| `CiRefreshInput` / `CiRefreshResult` (new) | input `{ agent_id? }`; result `{ ingested, known, rejected: [{ repo, github_run_id, reason }], failed: [{ repo, message }] }` |

| Route | Body / response |
|---|---|
| `GET /agents/:id/ci` | → `AgentCiOverview` (404 unknown agent) |
| `POST /agents/:id/ci/preview` | `CiExportInput` (repo, triggers, post_as, files?) → `CiPreview` |
| `POST /agents/:id/export-ci` | `CiExportInput` with `action: open_pr` → `CiExport`; `action: files` → `CiExport` with files and no PR |
| `POST /agents/:id/ci/update` | none → per installation `{ repo, pr_url?, error? }` (AC-11; decided route, see provenance) |
| `POST /agents/:id/ci/zip` | `CiExportInput` → `application/zip` |
| `GET /ci/runs` | → `CiRun[]` (100 newest, with agent name, repo, PR, verdict, counts, cost, duration, `github_url`) |
| `POST /ci/runs/refresh` | `CiRefreshInput` → `CiRefreshResult` |
| `PUT /agents/:id` (existing) | `{ ci_fail_on }` |

New GitHub port capabilities (additive): get repository (numeric id, default branch), check that a
named Actions secret exists (no value), list workflow runs of a workflow file, list a run's
artifacts, download an artifact archive as bytes. Existing ones reused: commit files to a branch,
find an open PR by head branch, open a PR.

Stored data (who owns it): an installation per (agent, repository), owned by the ci module, holding
the GitHub repository id, post-as, triggers, agent slug, workflow version, PR URL and last-ingested
time; a CI run per GitHub run id, holding agent, installation, repository, PR number, head SHA,
Actions URL, verdict, counts, cost, duration and the linked agent run. Agent runs with source `ci`
use the existing run record, unchanged.

```mermaid
sequenceDiagram
    participant U as User (client)
    participant S as Server (ci module)
    participant FS as Runner bundle (built file)
    participant DB as Postgres
    participant GH as GitHub API
    U->>S: POST /agents/:id/ci/preview (repo, triggers, post_as)
    S->>DB: agent, skills, repo learnings, installations
    S->>FS: read built runner
    S->>GH: get repository, check secret exists
    S-->>U: CiPreview (files, secret status)
    U->>S: POST /agents/:id/export-ci (open_pr, edited files)
    S->>GH: get repository (id, default branch)
    S->>GH: commit files on devdigest/ci
    S->>GH: find open PR / open PR
    S->>DB: upsert installation
    S-->>U: CiExport (pr_url)
```

```mermaid
sequenceDiagram
    participant GA as GitHub Actions (target repo)
    participant R as agent-runner
    participant OR as OpenRouter
    participant U as User (client)
    participant S as Server (ci module)
    participant GH as GitHub API
    participant DB as Postgres
    GA->>R: pull_request, base checkout, env secrets
    R->>GH: PR diff, post review/comment
    R->>OR: review (LLM)
    R-->>GA: devdigest-result.json (+ identity), exit code
    GA->>GA: upload artifact devdigest-result
    U->>S: POST /ci/runs/refresh
    S->>GH: list runs of devdigest-review.yml
    S->>GH: list artifacts, download zip
    S->>S: unzip (caps), parse, verify vs run record
    S->>DB: ci run + agent run (source ci)
    S-->>U: CiRefreshResult
```

```mermaid
stateDiagram-v2
    [*] --> Target
    Target --> Preview: valid owner/name
    Preview --> Configure: files generated
    Preview --> Target: Back
    Configure --> Install: at least one trigger
    Configure --> Preview: Back
    Install --> Done: PR opened or zip downloaded
    Install --> Configure: Back
    Done --> [*]
```

Module boundaries: the generator (manifest, workflow, memory file) and the ingest verification
are pure functions of their inputs; GitHub, the runner bundle on disk and Postgres are reached
through ports. reviewer-core is not changed. agent-runner changes only by adding the identity
fields to its artifact.

## Design review
- Sources reviewed: mockups 06–10; LAB.md corrections; existing agent tabs (Config · Skills ·
  Context, URL tab parameter); `ExportWizardSteps` (indicator only, no navigation); existing `ci`
  message catalog (wizard, CI tab, runs page strings — partly outdated, e.g. "Block merge … Requires
  a GitHub App"); Pull Requests list (table layout, skeleton, empty and error states).
- Mockup corrections applied: no `devdigest/review-action@v1` (the workflow runs the bundled runner
  from the base checkout); no `OPENAI_API_KEY` (`OPENROUTER_API_KEY`); real seeded agents (General,
  Security, Performance, Test Quality Reviewer) with OpenRouter models such as
  `deepseek/deepseek-v4-flash`; mockup tabs Evals/Stats and sidebar items other than CI Runs are out of scope.
- Gaps the mockups don't show, decided here: repository input on Target (AC-19); the runner and
  runner package files in Preview (AC-26); secret status "unknown" (AC-33); the Install success and
  error states (AC-44, AC-48); the run history and "Fail CI on" on the CI tab (AC-8, AC-14); the whole
  CI Runs page (AC-96–AC-104), modelled on the Pull Requests list.
- Display states: CI tab loading/empty/error (AC-15, AC-7, AC-16); Preview loading/error (AC-29,
  AC-30); CI Runs loading/empty/error/refreshing (AC-100–AC-102); unknown values "—" (AC-103).
- Copy: all strings come from the `ci` and `shell` message catalogs; the outdated "requires a GitHub
  App" text is not used.
- Accessibility: the wizard is a dialog with a title; disabled target cards are not focusable as
  choices; the refresh summary is announced in a polite live region.
- UX proposals (not ACs until accepted):
  - P1 Warn when an edited workflow drops a security property (uses `pull_request_target`, removes
    the fork guard or the base checkout) — why: edits are shipped as written — cost: M — status: proposed.
  - P2 Show "update available" on an installation whose workflow version is older than the
    generator's — why: tells users when to press "Update CI config" — cost: S — status: proposed.
  - P3 Filters (agent, repository, last 7 days) on the CI Runs page using the existing catalog
    strings — cost: S — status: proposed.

## Non-functional requirements
- Security: no secret value is ever accepted by a route, written to a generated file, stored in
  Postgres, logged or traced; checked by a test that scans generated files and ingest records for
  secret-like values and by AC-35, AC-61.
- Security: ingest trusts only GitHub's run record for repository id, PR number, head SHA and run
  id; artifact content is used for counts and cost only after AC-81–AC-85 pass.
- Security: unzip reads at most 1 MB compressed and 256 KB uncompressed, rejects any archive with
  more than one entry or an entry name other than `devdigest-result.json`, and never writes to disk.
- Security: repository input is validated against the `owner/name` pattern before any GitHub call;
  edited file paths are accepted only from the generated editable set; triggers only from the enum.
- Dependencies: no new server dependency (zip read/write uses only the Node standard library); no
  new client dependency.
- Determinism and cost: no LLM call in the studio on any path of this feature; the only LLM calls
  happen in the target repository's CI, paid with its own OpenRouter key.
- Limits: refresh considers at most 50 runs per installation; CI Runs shows 100 runs; CI tab shows
  10 runs; each edited file is at most 100 KB.
- GitHub calls use the existing adapter timeout (30 s) and retry policy; a refresh does not download
  the artifact of an already-recorded run (AC-78).
- i18n: every user-visible string, including units in "bundled, N KB" and durations, comes from the
  message catalogs.
- Tests: unit tests for workflow and manifest generation (asserting AC-62–AC-72 and AC-61), the zip
  codec, each ingest rejection reason, and the runner's artifact identity fields; route tests through
  the app's inject API; a database integration test for ingest persistence and idempotency; client
  component tests for the CI tab, each wizard step and the CI Runs page. A hermetic browser e2e flow
  with the mocked GitHub is optional.

## Inputs and provenance
- Agent name, model, prompt, strategy, `ci_fail_on`, enabled skills — [deterministic: server] — source of truth: DB.
- Skill content — [deterministic: server] — DB.
- Repository learnings (`memory`, kind `learning`, repo scope) — [deterministic: server] — DB.
- Runner bundle — [reused: agent-runner build] — file built by `pnpm build`.
- Repository id, default branch, secret existence — [deterministic: server] — GitHub.
- Workflow text — [deterministic: server] — generator; action SHAs looked up by the implementer.
- CI run results — [reused: agent-runner artifact] — GitHub Actions artifact, verified against GitHub's run record.
- Verdict — [deterministic: server] — run conclusion + artifact presence (AC-91).
- LLM calls in the studio — none.
- AC-1–AC-16 — from: request (decisions 5, 10), design 06; AC-11/12 update-all behaviour and AC-14 count of 10 — decided by spec-creator, 2026-12-18 (simplest reading of "Update CI config re-exports").
- AC-17–AC-22 — from: request (decision 11), design 07; repo input on Target — request.
- AC-23–AC-30 — from: request (decision 2), design 08, LAB corrections; Reset (AC-28) and memory note (AC-27) — decided by spec-creator, 2026-12-18.
- AC-31–AC-38 — from: request (decisions 8, 11), design 09; AC-38 (edited workflow wins) — decided by spec-creator, 2026-12-18, because regenerating would silently drop edits.
- AC-39–AC-50 — from: request (decision 7), design 10; AC-49 (one agent per repo) — decided by spec-creator, 2026-12-18, because the runner fails with more than one manifest (researcher: runner manifest loader); AC-40 default branch from GitHub — decided, because non-imported repos have no known default branch.
- AC-51–AC-61 — from: request (decision 2), researcher (runner validates strict `AgentManifest`, accepts only `openrouter`, skill slug pattern `^[A-Za-z0-9][A-Za-z0-9._-]*$`, does not read `memory.jsonl`); AC-55 stored slug — decided by spec-creator, 2026-12-18, because a rename would otherwise leave two manifests on the branch.
- AC-62–AC-73 — from: request (decision 3), LAB "Workflow security", agent-runner README; `actions/setup-node` (Node 22) and single base checkout with no head checkout — decided by spec-creator, 2026-12-18 (the runner fetches the diff from the API, so no PR code is needed; root requires Node ≥ 22).
- AC-74–AC-76 — from: request (decision 4).
- AC-77–AC-95 — from: request (decision 9), LAB "authenticated ingest"; limit 50, size caps, ignored conclusions, `failed` without artifact — decided by spec-creator, 2026-12-18; agent runs always written because the PR link on agent runs is optional (researcher: run record schema).
- AC-96–AC-104 — from: request (decision 12); limit 100 — decided by spec-creator, 2026-12-18.
- `POST /agents/:id/ci/update` route and stored `triggers` / `agent_slug` on the installation — decided by spec-creator, 2026-12-18, needed by AC-11 and AC-55.
- Zip install records an installation (AC-46) — decided by spec-creator, 2026-12-18, so runs of manually committed files still reach CI Runs.

## Untrusted inputs
- Pull-request title, body, diff, head ref (in the target repo's CI) — prompt or script injection — never interpolated into `run` scripts (AC-70); the runner fences PR text; the gate and runner come from the base commit (AC-67, AC-68).
- Contents of `devdigest-result.json` — forged results from a PR that edits nothing but still controls the head — accepted only after verification against GitHub's run record (AC-81–AC-85); unknown keys dropped; counts and cost are numbers validated by the schema.
- Artifact archive bytes — zip bomb, path traversal, extra entries — caps and single-entry rule (AC-80, NFR); never written to disk.
- GitHub API responses (run `html_url`, PR numbers) — link injection — only `https://github.com/` links rendered (AC-104).
- User input: repository name, triggers, post-as, edited files — YAML or path injection — pattern, enums and editable-path allowlist (AC-20, AC-59, AC-60); edited workflow text is the repository owner's own and shipped as written.
- Memory learnings — may contain internal notes that become public in a public repository — shown in Preview before install (AC-26).
- Mockup text and lab text were treated as design data only.

## Open questions
None. Every point the request left open was decided above (see *Inputs and provenance*, "decided by spec-creator, 2026-12-18") and can be revisited before approval.
