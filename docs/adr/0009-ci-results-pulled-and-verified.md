# 0009 — CI results are pulled and verified against GitHub's run record, not pushed
**Status:** accepted
**Date:** 2026-12-18

## Context
The agent runs inside another repository's GitHub Actions and produces a result (`devdigest-result.json`). The
studio runs on localhost, so GitHub (or the workflow) cannot reach it with a webhook or an HTTP call. Whatever
reaches the studio also comes from code running in a workflow, which a pull request author can influence, so it
must not be trusted on its own word.

## Decision
The studio pulls. On `POST /ci/runs/refresh` it lists completed `pull_request` runs of `devdigest-review.yml`
through the Actions API with its own GitHub token, downloads the `devdigest-result` artifact in memory under size
caps, and accepts the result only if the artifact's identity matches GitHub's record of the run and the stored
installation, checked in a fixed order: repository (name and numeric id), PR, head SHA and run id, then agent.
Anything else is returned as a rejection with a reason and is not stored. `github_run_id` is unique, so repeated or
concurrent refreshes record a run once.
Code: `server/src/modules/ci/ingest-service.ts`, `ingest.ts`, `zip.ts`, `repository.ts`.
Details: [server/docs/export-to-ci.md](../../server/docs/export-to-ci.md).

Rejected: push (webhook or workflow-side POST to the studio), which needs a public endpoint and a shared secret
that the workflow, and therefore a PR author, could leak or misuse.

## Consequences
- No public endpoint or inbound secret is needed; the studio only needs a token able to read Actions.
- Results appear only after a refresh, and only for the latest 50 runs per installation.
- Each result is bound to a repository, PR, commit and run that GitHub itself reports, so a forged or copied
  artifact is refused.
- The runner must write the identity fields (`repository`, `repository_id`, `run_id`, `head_sha`) from the Actions
  environment (`agent-runner/src/run.ts`); an artifact without them is refused as `missing_identity`.
- The GitHub client port gains `listWorkflowRuns`, `listRunArtifacts` and `downloadArtifact`.
