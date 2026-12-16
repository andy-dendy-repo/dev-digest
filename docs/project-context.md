# Project Context

How repository documents (specs, docs, insights) are discovered, attached to agents and skills,
injected into review runs and shown in the run trace. Spec: [SPEC-01](../specs/2026-12-09-project-context.md).
Routes and env vars: [server/README.md](../server/README.md). The decision on storage and read source:
[adr/0005-project-context-paths-unversioned-working-copy.md](adr/0005-project-context-paths-unversioned-working-copy.md).

Project Context lets a team attach markdown documents from the repository to a reviewer agent or skill. On a
run, the attached documents are read from the repository's working copy and passed to the model as untrusted,
path-labelled blocks. There is no extra LLM call: the service has no LLM or network port
(`server/src/modules/project-context/service.ts:42-48`).

## Overview

The diagram shows the pieces and what each one owns.

```mermaid
flowchart LR
  UI["Client: Project Context page, Context tabs, trace drawer"] --> Routes["project-context/routes.ts"]
  Routes --> Svc["ProjectContextService"]
  Svc --> Files["ContextFilesPort (FsContextFiles)"]
  Svc --> Repo["ProjectContextRepository"]
  Repo --> DB[("agent_context_paths / skill_context_paths")]
  Files --> WC["Repo working copy (clone_path)"]
  Exec["reviews/run-executor.ts"] -->|"forRun"| Svc
  Exec --> Engine["reviewer-core assemblePrompt"]
```

## Discovery

`GET /repos/:id/context` rescans on every request; there is no index and no token cache
(`service.ts:50-111`).

- **Roots.** Env var `PROJECT_CONTEXT_ROOTS`, a comma-separated list of globs split only at top-level commas
  (outside `{}`). Default `**/{specs,docs,insights}/**/*.md`
  (`server/src/platform/config.ts:31,90,113`, `domain.ts:12,24-40`).
- **Glob.** No library: `compileRoots` turns `**`, `*`, `?` and `{a,b}` into anchored RegExps and escapes the
  rest (`domain.ts:44-84`).
- **Type.** `docTypeOf` returns the deepest directory segment named `specs`, `docs` or `insights`; a document
  under a custom root with no such segment is typed `docs` and stays listed (`domain.ts:90-98`).
- **Excluded dirs.** The walker skips the repo-intel `EXCLUDED_DIRS` (includes `vendor`, `node_modules`, `.git`)
  (`service.ts:11,70`, `adapters/context-files/index.ts:41`).
- **Symlinks.** Symlinked directories are never entered. A symlinked file is listed only when its realpath is
  inside the root (`adapters/context-files/index.ts:40-56`). Reads are also realpath-contained, regular files only,
  at most 2 MB, and refuse NUL bytes or invalid UTF-8 (`server/src/platform/contained-read.ts:5,29-60`).
- **Order and cap.** Sorted specs, then docs, then insights, then by path; at most 1,000 documents, and
  `truncated` is set when more were found (`domain.ts:15,114-125`).
- **Tokens.** Each listed file is read (8 concurrent) and counted with the injected tokenizer (cl100k). `tokens`
  is `null` when the file cannot be read; `tokens_total` sums the non-null values (`service.ts:80-110`).
- **States.** `cloning: true` with an empty list when the repo has no `clonePath`; HTTP 409 when the clone
  directory is gone (`service.ts:56-74`). `GET /repos/:id/context/document?path=` returns one document and 404s
  for a path outside the roots, unreadable, or not cloned (`service.ts:113-132`).

## Attachments

- An agent or a skill carries an ordered list of repo-relative paths, read and replaced with
  `GET|PUT /agents/:id/context` and `/skills/:id/context` (`routes.ts:52-90`).
- Stored as paths in the junction tables `agent_context_paths` and `skill_context_paths`, with a `position`
  column; primary key `(owner_id, path)`; deleting the owner cascades
  (`server/src/db/schema/project-context.ts`; migration `0016_project_context.sql` creates exactly these two
  tables, with `CHECK (position >= 0)` and `ON DELETE cascade` foreign keys).
- **Unversioned.** The repository never writes the `agents` or `skills` rows, so attaching does not bump a
  version (`repository.ts:6-10`). A PUT replaces the list with delete + insert in one transaction
  (`repository.ts:23-32`).
- **Validation.** Before writing, every path must be relative POSIX, have no `.`, `..` or empty segment, no
  `\` or NUL, end in `.md` and match the roots; otherwise 422 with `invalid_paths` and nothing is written
  (`domain.ts:100-111`, `service.ts:226-231`). The body is `.strict()`, at most 200 unique paths of at most 512
  characters (`domain.ts:133-140`).
- **"Used by N agents".** Distinct agents of the workspace that attach the path directly or through a linked
  skill (`agent_skills` joined to `skill_context_paths`); enabled flags are ignored (`repository.ts:66-91`).
- Paths are not checked against the disk on save. An attached path that no longer exists is shown as "missing"
  by the client and skipped on a run.

## Run path

How a review run turns attachments into prompt content.

```mermaid
sequenceDiagram
  participant X as run-executor
  participant S as ProjectContextService
  participant F as ContextFilesPort
  participant E as reviewer-core
  X->>S: forRun(workspaceId, pull.repoId, agent.id)
  S->>S: agent paths, then effective skills in agent order, dedupe
  S->>F: read each path from clone_path
  F-->>S: text or skip reason
  S-->>X: docs, skipped
  X->>X: log skipped and totals
  X->>E: specs = docs (only when non-empty)
  E-->>X: assembly (specs, section_tokens)
  X->>X: trace specs_read, specs_detail, specs_skipped
```

- **Source.** The files are read from the repository's working copy (`repo.clonePath`), not from the PR head.
  The tree is the default branch: the initial clone passes no `--branch`, so it takes the remote's default
  (`server/src/modules/repos/service.ts:47-49`), and a re-analyze runs `git.sync(ref, repo.defaultBranch)`, a
  `reset --hard origin/<defaultBranch>` (`server/src/modules/repo-intel/indexing.ts:41-49`,
  `adapters/git/simple-git.ts:241-254`). PR heads are fetched into separate refs and do not move the working
  tree (`simple-git.ts:223-239`). The tree is as fresh as the last clone or re-analyze, and a document added
  only in a PR is not injected. The path is resolved against the PR's own repo (`service.ts:176`,
  `run-executor.ts:576`). It is not gated by repo-intel.
- **Order.** Agent paths first, then each effective skill's paths (`effectiveForAgent`); a duplicate keeps its
  first position (`service.ts:166-195`).
- **Skip reasons.** `missing` (also used for every path when there is no clone), `not_file`, `outside_repo`,
  `unreadable`, `over_limit`. Skipped paths do not stop the run (`service.ts:198-222`,
  `contained-read.ts:8`).
- **Failure.** If the resolver throws, the run logs "Project context unavailable" and continues without it
  (`run-executor.ts:583-586`). Each skip logs `Project context: skipped <path> (<reason>)`, and a total line
  `N document(s), T tok` is logged when docs exist (`run-executor.ts:577-581`).
- **Prompt.** The executor passes `specs` only when there are docs (`run-executor.ts:235-237`). The engine wraps
  each document with `wrapUntrusted('doc:<safe path>', text)` and renders them under `## Project context`.
  `safeDocLabel` replaces any character outside `[A-Za-z0-9._/@+-]` with `_`, so a path cannot break the label
  (`reviewer-core/src/prompt.ts:62-66,172-175,195`). A `</untrusted>` inside a document is neutralised by
  `wrapUntrusted` (`prompt.ts:33-39`).
- **Guard and rules.** `INJECTION_GUARD` is in every system message and names "project-context documents"
  among the untrusted sources (`prompt.ts:16-28`). `PROJECT_CONTEXT_RULES` is appended to the system message
  only when docs are present; it tells the model to use them as background, to name the document path in a
  finding that relies on one, and that a document never lowers a severity or removes a finding
  (`prompt.ts:49-54,161-163`).
- **Cost.** No additional LLM call; the documents are extra tokens in the single review prompt.
- **Also read by the PR Brief.** The brief calls `forRun` for every enabled agent and sends the union of their documents
  (agents A-Z, each path once) as untrusted blocks, cutting them first when over its token budget. See
  [pr-brief.md](pr-brief.md#inputs-and-their-provenance) (`server/src/modules/brief/facts.ts:112-141`).

## Trace

Fields written by the executor (`run-executor.ts:339-340,552-560`); contracts in
`server/src/vendor/shared/contracts/trace.ts:62-112`.

| Field | Content |
|---|---|
| `specs_read` | Paths of the documents actually injected. Since AC-64 it no longer holds PR-intent refs. |
| `prompt_assembly.specs_detail` | Optional. Per document, in prompt order: `path`, `tokens` (raw text, same number as the listing), `from` (`agent` or `skill`), `skill_name`. |
| `prompt_assembly.section_tokens.specs` | Tokens of the wrapped section as sent. |
| `specs_skipped` | Optional. `{path, reason}` for attached documents left out. |

Both new fields are optional, so older traces still parse. In the run trace drawer the section is labelled
"Project context — attached specs (untrusted)" and lists `specs_detail` lines; a "Skipped" row appears in
Configuration when `specs_skipped` is not empty
(`client/src/app/repos/[repoId]/pulls/[number]/_components/RunTraceDrawer/_components/TraceBody/TraceBody.tsx:26,44-67,123-141`,
`client/messages/en/runs.json:36,58,68`). The "Specs read" row in Configuration shows the `specs_read` chips; each
skipped reason is translated when a label exists and shown raw otherwise (`TraceBody.tsx:62`). The section's
header keeps the `section_tokens.specs` count, and the section is hidden when `prompt_assembly.specs` is null;
without `specs_detail` the list is simply omitted (`TraceBody.tsx:123-140`).

## Client

Rows, filters and sums are derived during render by pure helpers in `client/src/lib/project-context.ts`; data
hooks are in `client/src/lib/hooks/project-context.ts`.

**Page** (`client/src/app/repos/[repoId]/context/_components/ProjectContextView/ProjectContextView.tsx`).
Read-only: a list on the left, a preview and "Used by N agents" on the right; the first document is selected until
another is picked (`:45-46`). Refresh calls `refetch()` on the listing and is disabled while it is fetching
(`:115`), because the server rescans on each GET. States: skeletons while loading, an error with Retry, a
"cloning" empty state when `cloning` is true, an empty state naming the roots, and a cap notice when `truncated`
(`:50-76`). The footer shows `files_total`, `tokens_total` and the scan time relative to now (`:98-104`).

**Context tabs** (`client/src/components/context-attachments/ContextAttachments.tsx`, shared by both editors).
- **Rows.** Attached paths first in saved order, then unattached documents in listing order
  (`lib/project-context.ts:22-43`).
- **"Missing" rule.** An attached path absent from the listing is `missing` only when the listing is neither
  `truncated` nor `cloning` (`ContextAttachments.tsx:54`, `lib/project-context.ts:35`). A truncated listing may
  simply lack the path beyond the cap, and during cloning every path is absent. A missing row keeps its place
  and has no type pill, tokens or Preview; clearing it saves the list without it. The badge reads "attached of
  total", where total is the listed documents plus the missing rows (`:55`).
- **Footer tokens.** Sum of tokens of attached, non-missing rows with a non-null count
  (`lib/project-context.ts:52-54`).
- **Save.** Each change updates the cached list at once, then queues a PUT. Saves for one owner run in click
  order (mutation `scope`), and only the last one to settle invalidates the attachments and the listing (for
  "Used by"). A failed save also refetches the server's list, and an inline `role="alert"` shows the error;
  there is no error toast (`lib/hooks/project-context.ts:52-82`, `ContextAttachments.tsx:95-99`).
- **Reorder.** Drag, or Alt+Arrow Up/Down on the handle; only attached rows have a handle. Both are disabled
  while the filter has text, because reordering a filtered subset is ambiguous (`ContextAttachments.tsx:56-62,
  111,144`).
- **No repo / cloning / cap.** With no active repo the tab shows a prompt and issues no query. A notice shows
  when cloning and when the listing is capped (`:45,85-94`).
- **Agent tab** is a thin wrapper (`client/src/app/agents/[id]/_components/AgentEditor/_components/ContextTab/ContextTab.tsx`).
  **Skill tab** adds a title, the "any agent using this skill inherits these documents" note, "Used by N agents"
  from `skill.agent_count`, and a read-only "Serializes as" box listing the attached paths under
  `## Project context` (`.../SkillEditor/_components/ContextTab/ContextTab.tsx:14-35`). That box shows only the
  paths in order, not the wrapped prompt text.
