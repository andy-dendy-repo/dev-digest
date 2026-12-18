# Export to CI: CI tab, wizard and CI Runs page

How the studio UI for Export to CI is put together. The server side (generation, PR, ingest) is in
[../../server/docs/export-to-ci.md](../../server/docs/export-to-ci.md). All strings are in
`client/messages/en/ci.json`.

## Pieces

| Piece | Path | Role |
|---|---|---|
| CI tab | `src/app/agents/[id]/_components/AgentEditor/_components/CiTab/` | Installations of this agent, "Fail CI on" select, last 10 runs, "Update CI config", entry to the wizard |
| Export wizard | `src/app/agents/[id]/_components/ExportWizard/` | Modal: Target, Preview, Configure, Install |
| CI Runs page | `src/app/ci-runs/` (`CiRunsView`, `RefreshSummary`) | Workspace-wide table of runs and a Refresh button; nav item "CI Runs" (`src/vendor/ui/nav.ts:39`) |
| Shared pieces | `src/components/{ci-verdict,github-link,relative-time}`, `src/lib/github-urls.ts`, `src/lib/download.ts` | Verdict badge, safe GitHub links, relative times, blob download |
| Data hooks | `src/lib/hooks/ci.ts` | TanStack Query hooks and the `ciKeys` factory |

```mermaid
flowchart TD
  Page["ci-runs/page.tsx"] --> CiRunsView
  Editor["AgentEditor"] --> CiTab
  CiTab --> ExportWizard
  ExportWizard --> Steps["TargetStep, PreviewStep, ConfigureStep, InstallStep"]
  ExportWizard --> useExportWizard
  CiTab --> hooks["lib/hooks/ci.ts"]
  CiRunsView --> hooks
  useExportWizard --> hooks
  CiTab --> CiVerdict["components/ci-verdict"]
  CiRunsView --> CiVerdict
  CiRunsView --> GithubLink["components/github-link"]
  hooks --> api["lib/api.ts"]
```

## CI tab

`CiTab.tsx` loads `GET /agents/:id/ci` (`useAgentCi`). It shows skeleton rows, an inline `ErrorState` with retry,
an `EmptyState` with an "Add to CI" action when there are no installations, or one `InstallationRow` per
installation plus "Add repository". "Update CI config" is disabled without installations and posts to
`/agents/:id/ci/update`; per-repository results (PR link or error) are rendered by `UpdateResults`. The
"Fail CI on" select patches the agent's `ci_fail_on`. `RecentRuns` lists the overview's runs.

## Export wizard

State lives in one reducer in `useExportWizard.ts`; the four steps are presentational components in `_components/`.

- Entering Preview, or coming back to it after Target/Configure inputs changed, calls the preview mutation from the
  click handler, not from an effect (`useExportWizard.ts:108-120`). The inputs are keyed by
  `previewKey(repo, triggers, postAs)` (`helpers.ts:70`); a response for a stale key is ignored
  (`useExportWizard.ts:79-85`). Changing the repository clears the preview and the edits.
- Edits are stored per file path (`edits`), so they survive regeneration. A file counts as edited only if its text
  differs from the generated text; only edited editable files are sent as `files` (`helpers.ts:35-40,75-88`).
  The runner bundle is never editable.
- Configure shows trigger checkboxes, the status of `OPENROUTER_API_KEY` and `GITHUB_TOKEN` (status only, never a
  value, with a command hint when the key is not set), the post-as choice and the agent's fail-on policy. When the
  workflow file was edited in Preview, these controls are disabled because the edited workflow ships as written
  (`ExportWizard.tsx:27,89`, `ConfigureStep.tsx:33,44-48`).
- Install offers a pull request (`POST /agents/:id/export-ci`, action `open_pr`) or a zip download
  (`POST /agents/:id/ci/zip`, action `files`, saved through `downloadBlob`). Success shows the PR link or a
  download confirmation. Server errors, including the missing-workflow-permission message, show inline.
- All CI mutations set `meta: { errorToast: false }` so errors appear in the dialog, tab or page, not as toasts
  (`lib/hooks/ci.ts`).

## CI Runs page

`CiRunsView.tsx` loads `GET /ci/runs` (newest 100). Columns: repository, PR, agent, verdict, findings
(critical/warning/suggestion), cost, duration, time, and a "view job" link. Rows without a verdict show a dash; a
run whose agent was deleted shows a "deleted agent" label. Refresh posts `/ci/runs/refresh`; `RefreshSummary`
shows the count ingested and rejected, each rejected run with a readable reason, and installations that failed.
Success invalidates all `ci` queries, so the CI tab updates too.

Links to GitHub pass through `safeGithubUrl` (`lib/github-urls.ts:43`): only `https://github.com` URLs without
credentials or port become an `href`, because the URLs come from server data that derives from CI artifacts.
