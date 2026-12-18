# Export to CI and authenticated ingest

How the studio installs a DevDigest agent into a GitHub repository as a GitHub Actions workflow, and how it
later pulls the results back and decides which of them to believe. Explanation page; routes and contracts are
in the code linked below, env vars in [../README.md](../README.md). The UI is described in
[../../client/docs/export-to-ci-ui.md](../../client/docs/export-to-ci-ui.md).

Code: `server/src/modules/ci/` (`domain`, `generate`, `zip`, `ingest` are pure; `service`, `ingest-service` use
ports from `ports.ts`; `repository`, `routes` are the edges). Runner side: `agent-runner/`.

## Module layout

Routes are listed in `server/src/modules/ci/routes.ts:19-28`:
`GET /agents/:id/ci`, `POST /agents/:id/ci/preview`, `POST /agents/:id/export-ci`, `POST /agents/:id/ci/update`,
`POST /agents/:id/ci/zip`, `GET /ci/runs`, `POST /ci/runs/refresh`. The routes that carry edited files accept a
4 MiB body (`routes.ts:31`).

```mermaid
flowchart LR
  routes["routes.ts"] --> CiService["CiService (service.ts)"]
  routes --> CiIngestService["CiIngestService (ingest-service.ts)"]
  CiService --> generate["generate.ts (pure)"]
  CiService --> zip["zip.ts (pure)"]
  CiIngestService --> ingest["ingest.ts (pure)"]
  CiIngestService --> zip
  CiService --> ports["ports.ts: CiStore, RunnerBundleSource"]
  CiIngestService --> ports
  ports -.-> repository["repository.ts (Drizzle)"]
  ports -.-> fsBundle["adapters/runner-bundle/fs-runner-bundle.ts"]
  CiService --> gh["GitHubClient (adapters/github/octokit.ts)"]
  CiIngestService --> gh
```

## Export flow

The wizard calls preview (no GitHub write), then export (PR) or zip. Both share `CiService.prepare`
(`service.ts:165-212`):

1. The agent must exist and use the `openrouter` provider, otherwise a `ValidationError` (`service.ts:166-169`).
2. `getRepository` resolves the repository id, full name and default branch. A 403/404 becomes a `NotFoundError`
   naming the repository (`service.ts:175-183`).
3. One repository can host one agent: an installation of another agent in the same GitHub repository id is a
   `ConflictError` (`service.ts:185-188`).
4. The runner bundle is read through the `RunnerBundleSource` port; if `agent-runner/dist/index.js` is missing the
   call fails with a `ConfigError` asking for `pnpm build` (`service.ts:190-193`). The path comes from
   `AGENT_RUNNER_BUNDLE`, defaulting to `<repo>/agent-runner/dist/index.js` (`platform/config.ts:44,106-108`).
5. `buildBundle` generates the files (`generate.ts:152-179`): `.devdigest/agents/<slug>.yaml`, one
   `.devdigest/skills/<slug>.md` per skill, `.devdigest/memory.jsonl` (the repository's `learning` memories),
   `.devdigest/runner/index.js` and `package.json`, and `.github/workflows/devdigest-review.yml`. The agent slug
   is fixed by the first install (`service.ts:196`, `repository.ts:120`).

The preview response carries the secret status of `OPENROUTER_API_KEY` (`set`, `not_set` or `unknown`) and
`GITHUB_TOKEN` as `auto`; the runner file is sent with empty `contents` (`service.ts:77-104`).

```mermaid
sequenceDiagram
  participant W as Export wizard
  participant S as CiService
  participant G as GitHub API
  participant DB as ci_installations
  W->>S: POST /agents/:id/ci/preview
  S->>G: getRepository, actionsSecretStatus
  S-->>W: files, secret status
  W->>S: POST /agents/:id/export-ci (edited files)
  S->>S: prepare + applyEdits
  S->>G: commitFiles on branch devdigest/ci
  S->>G: findOpenPr, else openPullRequest
  S->>DB: upsertInstallation
  S-->>W: installation, pr_url
```

Export (`service.ts:106-116`): edits are applied (`applyEdits`, below), `commitFiles` writes one commit on
`devdigest/ci` layered on the branch tip, or on the default branch when `devdigest/ci` does not exist yet
(`octokit.ts:292-360`). The branch name is the constant `CI_BRANCH` (`domain.ts:8`); no input chooses it. Only a
404 on the branch lookup falls back to the base; any other error surfaces (`octokit.ts:310-315`). An open PR from
that branch is reused, else one is opened (`service.ts:227-235`). The installation is then upserted by
`(agent_id, repo_github_id)` (`repository.ts:104-132`). A zip export builds the same files, stores no PR URL and
returns a STORE-only zip (`service.ts:118-128`, `zip.ts:50`).

"Update CI config" (`service.ts:131-152`) re-runs the export for every installation of the agent with its stored
triggers and `post_as`; a failure is reported per repository and does not stop the others.

Edits (`generate.ts:210-221`): only paths the generator marked editable are accepted (manifest, skills, workflow);
any other path is a `ValidationError`. A manifest edit must be JSON that passes `AgentManifest.strict()` with
provider `openrouter` (`generate.ts:190-207`). The workflow is not validated; the wizard locks the trigger and
post-as controls once it is edited.

A commit rejected with 403/404, or 422 mentioning "workflow", becomes an `ExternalServiceError` explaining the
token needs workflow-write permission (`service.ts:60-75,223-225`).

## The generated workflow

Template: `generate.ts:87-139`; pinned action SHAs: `domain.ts:36-40`.

| Property | How the template does it |
|---|---|
| Trigger | `pull_request` only, with the chosen `types` (canonical order `opened, synchronize, reopened`); never `pull_request_target` |
| Permissions | `contents: read`, `pull-requests: write` and nothing else |
| Pinned actions | `checkout`, `setup-node`, `upload-artifact` by full commit SHA with the version in a comment |
| Fork guard | job `if: github.event.pull_request.head.repo.full_name == github.repository` |
| Trusted code | the base commit is checked out into `.devdigest-base` (`ref: ...base.sha`, `persist-credentials: false`); the runner and `.devdigest/` are read from there, not from the PR head |
| No runner on base yet | the step checks `[ -f .devdigest-base/.devdigest/runner/index.js ]`, prints a notice and exits 0 |
| Secrets | `OPENROUTER_API_KEY` and `GITHUB_TOKEN` only in the step's `env`; no `${{ }}` inside the `run:` script |
| Result | `upload-artifact` with `if: always()`, name `devdigest-result`, `if-no-files-found: ignore` |

Consequences you should know when installing:

- The install PR's own run does not review anything: the base branch has no runner yet, so the step exits 0.
  It has no artifact and, if ingested, is refused as `invalid_artifact` (`ingest.ts:64-66`).
- On a fork PR the job is skipped. A skipped job counts as a passing required check on GitHub, so a fork PR can
  merge without a DevDigest review.
- The runner posts a review per run; a later clean run does not clear an earlier "changes requested" review
  (a property of `agent-runner`, not of this module).
- The studio's GitHub token needs permission to write workflow files: Workflows (with Contents) for a
  fine-grained token, or the `workflow` scope for a classic one (`service.ts:60-62`).

## Ingest flow

The studio runs on localhost, so GitHub cannot call it; it pulls. Why, and what that implies:
[ADR 0009](../../docs/adr/0009-ci-results-pulled-and-verified.md).

`POST /ci/runs/refresh` (optionally for one agent) runs `CiIngestService.refresh` (`ingest-service.ts:47-64`).
Per installation:

1. List the latest 50 completed `pull_request` runs of `devdigest-review.yml` (`ingest-service.ts:77-81`,
   `domain.ts:31`). A 404 (workflow not merged yet) counts as zero runs (`ingest-service.ts:82-86`).
2. Skip run ids already in `ci_runs` (`knownRunIds`, counted as `known`) and conclusions other than `success` or
   `failure` (`ingest-service.ts:88-94`, `ingest.ts:30`).
3. Look for the `devdigest-result` artifact. Expired or over 1 MiB is unreadable; otherwise download (the adapter
   enforces the same cap) and read the single entry (`ingest-service.ts:132-150`).
4. `classifyRun` decides (`ingest.ts:53-112`).
5. A recorded run is stored by `recordRun` and counted `ingested`; a refused one goes to `rejected[]` with its
   reason.

```mermaid
sequenceDiagram
  participant UI as CI Runs page
  participant I as CiIngestService
  participant G as GitHub Actions API
  participant DB as Postgres
  UI->>I: POST /ci/runs/refresh
  loop each installation
    I->>G: listWorkflowRuns (completed, pull_request)
    I->>DB: knownRunIds
    loop each new success/failure run
      I->>G: listRunArtifacts, downloadArtifact
      I->>I: readSingleEntry, classifyRun
      I->>DB: recordRun (ci_runs + agent_runs source=ci)
    end
    I->>DB: setLastIngested
  end
  I-->>UI: ingested, known, rejected, failed
```

### Verification order

The artifact is written by code running in a workflow, so it is data to check, not truth. The facts it is checked
against come from GitHub's run record (`WorkflowRunSummary`, `octokit.ts:429-437`) and the stored installation.
Checks run in this order (`ingest.ts:70-97`):

| Order | Check | Reason on failure |
|---|---|---|
| 0 | JSON parses and matches `CiResultArtifact` | `invalid_artifact` |
| 1 | `repository`, `repository_id`, `head_sha`, `run_id` all present | `missing_identity` |
| 2 | repository: name equals the installation's (case-insensitive) and `repository_id` equals `repo_github_id` | `repository_mismatch` |
| 3 | PR: run has a PR and `pr_number` equals its first | `pr_mismatch` |
| 4 | `head_sha` equals the run's and `run_id` equals the run id | `run_mismatch` |
| 5 | `agent` equals the installed agent's name | `agent_mismatch` |

Without an artifact: a `failure` run is recorded with verdict `failed` (PR number from the run; none means
`pr_mismatch`); a `success` run is `invalid_artifact`. With a valid artifact the verdict is `passed` for a
`success` conclusion and `changes_requested` for `failure`. `skipped`, `cancelled` and other conclusions are
ignored. The artifact's identity fields are produced by the runner from the Actions environment
(`agent-runner/src/run.ts:162-172`).

### Caps on the zip

`readSingleEntry` (`zip.ts:111-152`) rejects without throwing: archive over 1 MiB, other than exactly one entry,
an entry not named `devdigest-result.json`, a method other than STORE/DEFLATE, a declared size over 256 KiB, an
inflated size that differs from the declared one (inflate itself is capped by `maxOutputLength`), or a CRC
mismatch. Nothing touches disk. Constants: `domain.ts:25-29`.

### Persistence and idempotency

`recordRun` (`repository.ts:212-261`) is one transaction: `INSERT ci_runs ... ON CONFLICT (github_run_id) DO
NOTHING`; if no row was inserted the result is `known`; else an `agent_runs` row (`source='ci'`, status `done` or
`failed`, never `running`, `provider='openrouter'`, `model=null`) is inserted and linked through
`ci_runs.agent_run_id`. The uniqueness of `github_run_id` (`db/schema/ci.ts:65`) makes concurrent refreshes safe.
`ci_installations` stores the numeric `repo_github_id` (stable across renames) and `last_ingested_at`; both tables
come from migration `0017_flawless_thena.sql`.

An error inside one installation is reported in `failed[]` and stops only that installation; only `AppError`
messages are returned, since other errors (database) can carry SQL parameters (`ingest-service.ts:54-61`).

## Limits

| Limit | Value | Where |
|---|---|---|
| Runs inspected per installation per refresh | 50 | `domain.ts:31` |
| Runs returned by `GET /ci/runs` | 100 | `domain.ts:32` |
| Runs in the agent CI overview | 10 | `domain.ts:33` |
| Artifact archive / entry | 1 MiB / 256 KiB | `domain.ts:28-29` |
| Edited files per request | 64 files, 100 000 characters each, 4 MiB body | `contracts/eval-ci.ts:214-217`, `routes.ts:31` |

Known gaps, as built: a skipped fork-PR job passes required checks; the install PR is not reviewed; a later clean
run does not clear an earlier "changes requested" review; the token needs workflow-write permission. Runs older
than the latest 50 are not seen by a refresh.

A `pull_request` workflow runs the workflow file from the PR's own merge commit. A PR that edits
`.github/workflows/devdigest-review.yml` can therefore skip or change the review step, and the runner leaves that file
out of the diff it reviews. The `.devdigest/` base checkout protects the manifest, skills and runner, but not the
workflow file itself. Mitigate in the target repo by requiring a reviewer for `.github/workflows/**` (CODEOWNERS plus a
ruleset). This is also why ingest rejects a `success` run without a result artifact (`invalid_artifact`) instead of
recording it as a pass.
