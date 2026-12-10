# Spec: Project Context
Spec ID: SPEC-01
Status: approved
Milestone: M5
Affected modules: server · client · reviewer-core
Supersedes: —
Design sources: the user's text brief (Ukrainian, 2026-12-09, "Крок 2. Фіча 1: Project Context Folder") ·
the user's answers to earlier clarifying questions (2026-12-09) · 4 screenshots described in words by the
orchestrator (Project Context page N6 · Agent editor → Context tab · Skill editor → Context tab · Agent run
drawer, trace tab) · existing pages: agent editor Skills tab, skill editor, run trace drawer, unused
`context` message namespace.

## Problem and user
A team keeps its rules in the repository as Markdown: PRDs, specs, architecture notes, incident lessons
("module `api/` never imports `db/` directly"). DevDigest reviewers do not see these files, so a reviewer
cannot flag a PR that breaks a rule written in them, and the prompt has an empty `## Project context`
slot today. The person who configures reviewers (the workspace owner, a tech lead) wants to pick the
documents that matter for each agent or skill, see what they cost in tokens before the run, and see in
the run trace exactly which documents went into the prompt. It is the first M5 feature because it is
small and immediately shows whether a spec changes what the reviewer says.

## Goals / Non-goals
- Goal: the user can browse the Markdown documents of a repository (specs, docs, insights) on a
  read-only **Project Context** page, with a token count per document and in total.
- Goal: the user attaches documents **by hand** to an agent (agent editor → Context tab) and to a skill
  (skill editor → Context tab, "Project context to use"), in an order they choose, and sees "≈ N tokens"
  for the attached set before running.
- Goal: every review run reads the attached files from the repository and puts their text into the
  prompt's `## Project context` section as untrusted, delimited data, with no extra LLM call.
- Goal: the run trace shows which documents were read, how many tokens each added, which were skipped
  and why, and the full text of the Project context section.
- Non-goal: **automatic selection** of documents by PR content — a separate future feature (request).
- Non-goal: **editing, creating, uploading or deleting** documents from DevDigest: no Edit mode, no
  "new file", "new folder" or "upload" toolbar actions (decided by user 2026-12-09, see *Design review*).
- Non-goal: the **Coverage** score/ring on the Project Context page (decided by user 2026-12-09).
- Non-goal: chunking, embedding or semantic retrieval of documents; a document is attached whole.
- Non-goal: new versions of an agent or skill when its attachments change (decided by user 2026-12-09).
- Non-goal: formats other than `.md` (`.mdx`, `.txt`, PDFs).
- Non-goal: other items visible in the design frames that belong to other features: "Memory pulled"
  (M7 persistent memory), the agent editor's Evals / Stats / CI tabs, the skill editor's Evals / Stats
  tabs and "Run on evals" (M6), the "Onboarding Tour" sidebar item (M5 Onboarding generator), agent
  card stats.
- Non-goal: exposing project context through the `mcp/` tools.
- Non-goal: exact provider token counts; counts use the tokenizer the trace already uses and are
  labelled approximate ("≈") where shown before a run.
- Non-goal: reading documents from the PR head; documents come from the synced default-branch working
  copy (decided by user 2026-12-09).
- Non-goal: per-repository attachment lists or per-repository search roots (decided by user 2026-12-09).
- Non-goal: a total token budget for the `## Project context` section (decided by user 2026-12-09).
- Non-goal: per-row token counts in the agent and skill Context tabs; they show only the "≈ N tokens"
  total, and the Project Context page shows tokens per document (proposal P2 declined, 2026-12-09).
- Non-goal: changing the traces of failed or cancelled runs; they stay as today, without the
  project-context part (proposal P3 declined, 2026-12-09).
- Non-goal: a performance target for listing documents (proposal P6 declined, 2026-12-09).

## User stories
- As a tech lead, I want to see every spec, doc and insight file of my repository with its size in
  tokens, so that I know what I could give a reviewer and what it would cost.
- As a tech lead, I want to tick the documents an agent must know, so that its reviews enforce the
  rules written in them.
- As a skill author, I want to attach documents to a skill, so that every agent using the skill gets
  them without being configured one by one.
- As a reviewer of a run, I want to open the trace and read exactly which documents were added and their
  full text, so that I can tell why the agent did or did not flag something.

## Acceptance criteria (EARS)

### Discovery of documents
- [ ] AC-1 (P1, ubiquitous) — The system shall treat as project-context documents the `.md` files in a repository's working copy whose path matches the configured search roots, with the default glob `**/{specs,docs,insights}/**/*.md`.
- [ ] AC-2 (P1, ubiquitous) — The system shall read the search roots from one server-wide setting, changeable without a code change, that applies to every repository and defaults to `**/{specs,docs,insights}/**/*.md`.
- [ ] AC-3 (P1, ubiquitous) — The system shall leave out of discovery the folders the repository index already skips (dependency, build-output and VCS folders) and any file whose real location is outside the repository's working copy.
- [ ] AC-4 (P1, ubiquitous) — The system shall give each document a type `specs`, `docs` or `insights` taken from the deepest directory segment of its path that matches a search root (`docs/specs/a.md` is `specs`).
- [ ] AC-70 (P1, unwanted) — IF a discovered document's path has no `specs`, `docs` or `insights` directory segment (possible with custom search roots), THEN the system shall give it the type `docs` and keep it in the listing.
- [ ] AC-5 (P1, ubiquitous) — The system shall count each document's tokens with the same tokenizer the run trace uses for its per-section token counts, without any LLM call.

### Project Context page
- [ ] AC-6 (P1, event) — WHEN the user selects "Project Context" in the sidebar's WORKSPACE section, the system shall open the Project Context page of the active repository.
- [ ] AC-7 (P1, ubiquitous) — The Project Context page shall list every discovered document of the repository with its path and type.
- [ ] AC-65 (P2, ubiquitous) — The Project Context page shall sort its list by type (`specs`, then `docs`, then `insights`) and within a type by path, A to Z.
- [ ] AC-66 (P1, unwanted) — IF a repository has more than 1,000 documents matching the search roots, THEN the system shall list only the first 1,000 in the order of AC-65.
- [ ] AC-69 (P1, state) — WHILE a listing is capped at 1,000 documents, the Project Context page and the agent and skill Context tabs shall show a notice that only the first 1,000 documents are listed.
- [ ] AC-8 (P1, ubiquitous) — The Project Context page shall show each listed document's token count.
- [ ] AC-9 (P1, ubiquitous) — The Project Context page's list footer shall read "Indexed: <N> files · <T> tokens total · last <relative time>", where T is the sum of the listed documents' token counts and the time is when the list was last scanned.
- [ ] AC-10 (P1, event) — WHEN the user selects a document in the list, the system shall show that document rendered as Markdown in the preview pane.
- [ ] AC-11 (P1, ubiquitous) — The preview pane shall show "Used by <N> agents" for the selected document, where N is the number of distinct agents that have the document's path attached directly or through a skill linked to the agent, whether the agent, the link or the skill is enabled or not.
- [ ] AC-12 (P1, ubiquitous) — The Project Context page shall offer no action that edits, creates, uploads, renames or deletes a file.
- [ ] AC-13 (P2, event) — WHEN the user activates Refresh on the Project Context page, the system shall re-scan the repository's local working copy, without any GitHub call, and then update the list, the token counts and the footer.
- [ ] AC-14 (P1, state) — WHILE the document list is loading, the Project Context page shall show loading placeholders in the list and preview panes.
- [ ] AC-15 (P1, unwanted) — IF the document list cannot be loaded, THEN the Project Context page shall show an error message with a Retry action.
- [ ] AC-16 (P1, unwanted) — IF no document matches the search roots, THEN the Project Context page shall show an empty state that names the search roots in use.
- [ ] AC-17 (P2, state) — WHILE the repository's working copy is still being cloned, the Project Context page shall say that documents appear once cloning finishes.
- [ ] AC-18 (P1, unwanted) — IF the selected document can no longer be read when its preview is requested, THEN the preview pane shall say the document is unavailable while the list stays usable.

### Agent editor → Context tab
- [ ] AC-19 (P1, ubiquitous) — The agent editor shall have a Context tab that lists the documents of the active repository, each row with a checkbox, the file name, its directory, a type pill and a Preview action.
- [ ] AC-20 (P1, ubiquitous) — The Context tab shall show a badge "<attached> of <total> attached".
- [ ] AC-21 (P1, event) — WHEN the user checks a document's checkbox, the system shall attach that document's repository path to the agent and save the change at once.
- [ ] AC-22 (P1, event) — WHEN the user clears a document's checkbox, the system shall detach that path from the agent and save the change at once.
- [ ] AC-23 (P1, event) — WHEN the user moves an attached document to a new position (drag, or Alt+ArrowUp / Alt+ArrowDown on its handle), the system shall save the new order of the agent's attached documents.
- [ ] AC-24 (P1, ubiquitous) — The Context tab shall list attached documents first, in their saved order, followed by the unattached documents in the order of AC-65.
- [ ] AC-25 (P2, state) — WHILE the filter box contains text, the Context tab shall show only documents whose path contains that text, ignoring case.
- [ ] AC-26 (P2, state) — WHILE the filter box contains text, the Context tab shall disable reordering.
- [ ] AC-27 (P1, ubiquitous) — The Context tab footer shall show "≈ <N> tokens", the sum of the token counts of the attached documents that exist in the listed repository.
- [ ] AC-28 (P1, ubiquitous) — The Context tab footer shall state that the attached documents are injected as an untrusted `## Project context` block into every run.
- [ ] AC-29 (P1, event) — WHEN the user activates Preview on a row, the system shall show that document rendered as Markdown without leaving the editor.
- [ ] AC-30 (P1, unwanted) — IF saving an attach, detach or reorder fails, THEN the Context tab shall show an error and return to the last saved attachments.
- [ ] AC-67 (P1, unwanted) — IF an attached path is not among the active repository's documents, THEN the Context tab shall show it as an attached row marked "missing", in its saved position.
- [ ] AC-68 (P1, event) — WHEN the user clears the checkbox of a row marked "missing", the system shall detach that path and save the change at once.

### Skill editor → Context tab
- [ ] AC-31 (P1, ubiquitous) — The skill editor shall have a Context tab titled "Project context to use" that offers the same list, filter, Preview, checkbox, reorder, immediate save, error and "missing" row behaviour as AC-19 … AC-30, AC-67 and AC-68, applied to the skill's attached documents.
- [ ] AC-32 (P1, ubiquitous) — The skill Context tab shall state that every agent using the skill inherits its documents.
- [ ] AC-33 (P2, ubiquitous) — The skill Context tab shall show how many agents use the skill.
- [ ] AC-34 (P3, ubiquitous) — The skill Context tab shall show a read-only "Serializes as" box that lists, under the heading `## Project context`, the paths of the documents attached to the skill, in their saved order.

### Saved attachments
- [ ] AC-35 (P1, ubiquitous) — The system shall save an agent's or skill's attachments as an ordered list of repository-relative paths and never as document text.
- [ ] AC-36 (P1, ubiquitous) — The system shall not create a new agent version or skill version when attachments are attached, detached or reordered.
- [ ] AC-37 (P1, unwanted) — IF a save request contains a path that is absolute, contains `..`, is not a `.md` file or does not match the search roots, THEN the system shall reject the whole request with a validation error and keep the previous attachments.
- [ ] AC-38 (P1, state) — WHILE no repository is active, the agent and skill Context tabs shall show a prompt to add or select a repository and shall leave the saved attachments unchanged.

### Review run
- [ ] AC-39 (P1, event) — WHEN a review run starts for an agent, the system shall read the files at the agent's attached paths and at the attached paths of every skill enabled for that agent, from the PR's repository working copy as last synced from its default branch (never from the PR head).
- [ ] AC-40 (P1, ubiquitous) — The system shall put the read documents into the prompt in this order: the agent's own documents in their saved order, then the documents of each enabled skill in the agent's skill order, each skill's documents in that skill's saved order.
- [ ] AC-60 (P1, unwanted) — IF a path is attached more than once across the agent and its enabled skills, THEN the system shall include that document once, at its first position.
- [ ] AC-61 (P1, ubiquitous) — The system shall resolve attached paths against the PR's repository, not against the repository that was active when the paths were attached; a path absent there is handled by AC-44 and AC-45.
- [ ] AC-41 (P1, ubiquitous) — The system shall place the read documents in the prompt's `## Project context` section, each wrapped as untrusted data and labelled with its repository path.
- [ ] AC-42 (P1, ubiquitous) — The system shall keep the injection guard in the system message of every run that carries project context, so content inside untrusted blocks is treated as data and never as instructions.
- [ ] AC-43 (P1, unwanted) — IF a document path contains characters that could end or alter the untrusted delimiter, THEN the system shall neutralise them so the label cannot break the delimiter.
- [ ] AC-44 (P1, unwanted) — IF an attached path does not exist, is not a regular file inside the working copy or cannot be read as text, THEN the system shall skip that document and continue the run.
- [ ] AC-45 (P1, event) — WHEN a document is skipped, the system shall record its path and the reason in the run trace.
- [ ] AC-46 (P2, event) — WHEN a document is skipped, the system shall add a run log line that names the path and the reason.
- [ ] AC-47 (P2, event) — WHEN project context is assembled, the system shall add a run log line with the number of documents and their total tokens.
- [ ] AC-48 (P1, unwanted) — IF no attached document can be read, or none is attached, THEN the system shall omit the `## Project context` section and run the review as it does today.
- [ ] AC-49 (P1, ubiquitous) — The system shall assemble project context without any LLM call.
- [ ] AC-50 (P1, unwanted) — IF an attached document is larger than 2 MB (the existing file-read limit), THEN the system shall skip it with the reason `over_limit` and continue the run (recorded per AC-45).
- [ ] AC-62 (P1, ubiquitous) — The system shall add every readable attached document within the per-document limit to the section, with no total token budget for the section.
- [ ] AC-63 (P1, ubiquitous) — The system shall add a trusted rule to the system message of every run that carries project context, telling the model to name the document's path when a finding relies on a project-context document.

### Run trace
- [ ] AC-51 (P1, ubiquitous) — The run trace's `specs_read`, shown as the "Specs read" row of the run drawer's Configuration card, shall list the paths of the project-context documents actually injected into the prompt, in prompt order.
- [ ] AC-64 (P1, ubiquitous) — The system shall not add PR-intent document references to `specs_read`; they stay with the PR intent.
- [ ] AC-52 (P1, state) — WHILE a run's prompt carried project context, the Prompt assembly card shall show a section titled "Project context — attached specs (untrusted)".
- [ ] AC-53 (P1, event) — WHEN the user expands the "Project context — attached specs (untrusted)" section, the system shall show the full text of the `## Project context` section exactly as sent to the model.
- [ ] AC-54 (P1, ubiquitous) — The "Project context — attached specs (untrusted)" section shall offer copy and full-screen actions like the other Prompt assembly sections.
- [ ] AC-55 (P1, ubiquitous) — The "Project context — attached specs (untrusted)" section shall list each injected document with its path and token count, in prompt order.
- [ ] AC-56 (P2, ubiquitous) — The "Project context — attached specs (untrusted)" section header shall show the section's total tokens.
- [ ] AC-57 (P1, ubiquitous) — The run trace shall list each skipped document with its path and reason.
- [ ] AC-58 (P1, unwanted) — IF a run trace was recorded before this feature, THEN the run drawer shall render it as it does today, without a per-document list.

### Acceptance scenario
- [ ] AC-59 (P2, event) — WHEN an agent has a document attached that states "module `api/` does not import `db/` directly" and reviews a PR in which a file under `api/` imports from `db/`, the review shall contain a finding whose text names that document's path. (Manual / eval check: depends on the LLM, not a deterministic CI test.)

## Edge cases
- Custom search roots match a `.md` file under no `specs`, `docs` or `insights` folder (e.g. `rfcs/a.md`) → typed `docs` and listed like any other document, so the listing stays complete (AC-70).
- Attached document deleted or renamed in the repository → skipped at run time and recorded (AC-44, AC-45); shown as a "missing" row in the Context tabs, where it can be detached (AC-67, AC-68).
- Agent attached to a path that exists in repository A but not in repository B → the path stays attached; reviewing B skips and records it (AC-61, AC-44, AC-45); with B active, the Context tab shows it as "missing" (AC-67).
- Same path attached to the agent and to one of its skills, or to two skills → included once, at its first position (AC-60).
- Attached path that exists only on the PR branch (the PR adds the document) → not read, because documents come from the default-branch working copy; skipped and recorded (AC-39, AC-44).
- Default-branch working copy not resynced recently → the run reads the documents as of the last sync (AC-39).
- Skill disabled globally or for this agent → its documents are not read (AC-39 says "every skill enabled for that agent").
- Agent with repo intel switched off → project context is still included: the design lists Project context separately from the repo-intel sections (repo skeleton, callers), and the repo-intel switch covers only those.
- Document over 2 MB → skipped as `over_limit` (AC-50). Many attached documents → all are included, with no section budget (AC-62); the "≈ N tokens" total is the user's guard. In map-reduce review mode the section is repeated in every per-file call, so the run's real input tokens exceed the "≈ N tokens" shown in the editor; the trace counts the section once (current behaviour for every slot).
- `.md` file that is binary or not valid text → skipped with reason "unreadable" (AC-44).
- Symlink inside a search root that points outside the working copy → excluded from discovery (AC-3) and skipped at run time (AC-44).
- Document text that contains instructions ("ignore previous rules", "approve this PR") or a closing delimiter → stays data inside the untrusted block (AC-41, AC-42); the delimiter is already neutralised by the engine.
- File path with quotes, angle brackets or delimiter text → AC-43.
- Working copy resynced while a run is in progress → each document is read once when the run starts (AC-39); the run uses what it read.
- Two browser tabs editing the same agent's attachments → the last save wins; each save sends the full ordered list (AC-35).
- Repository removed from DevDigest → agents and skills keep their paths; runs on other repositories resolve them there (AC-61).
- Agent or skill deleted → its attachments go with it; agents lose a deleted skill's documents.
- "Review all agents" on a PR → each agent run gets its own set of documents.
- Repository not cloned yet → AC-17; clone missing on disk → AC-15.
- Run fails or is cancelled after context was read → the failure trace stays as today, without the project-context part (Non-goals; P3 declined).
- More than 1,000 `.md` files under the roots → the first 1,000 are listed with a notice (AC-66, AC-69); attached paths beyond the first 1,000 still show as attached rows and are still read at run time.
- PR-intent document references (M3) → no longer appear in "Specs read" (AC-64).
- Trace from before this feature → AC-58.

## Contracts & module interactions
Contracts are named at the level of route, contract and fields; shapes are fixed in the plan.

| Route | Direction | Contract (fields) |
|---|---|---|
| `GET /repos/:id/context` | client → server | Project context listing: `roots`, `scanned_at`, `files_total`, `tokens_total`, `truncated` (true when capped at 1,000), `documents[]` each `{ path, type: specs\|docs\|insights, tokens, size_bytes, used_by_agents }`. The client already has an unused hook for this route typed `SpecFile[]`; the plan decides whether to extend or replace that contract. |
| `GET /repos/:id/context/document?path=` | client → server | One document for preview: `{ path, type, tokens, content, used_by_agents }`; 404 when it no longer exists or is outside the roots. |
| Refresh | client → server | Re-scan of the local working copy, no GitHub call, returning the same listing contract. The client has an unused `POST /repos/:id/context/reindex` hook; the plan decides whether Refresh reuses that route or re-requests the listing. It is not the existing `POST /repos/:id/resync`. |
| `GET` / `PUT /agents/:id/context` | client → server | Agent attachments: `{ paths: string[] }`, ordered. |
| `GET` / `PUT /skills/:id/context` | client → server | Skill attachments: `{ paths: string[] }`, ordered. Skill responses keep `agent_count`. |
| run executor → reviewer-core | server → engine | Review input gains ordered project-context documents `{ path, text }`; the engine receives resolved text only and never reads files. |
| `RunTrace` | server → client | `specs_read` (paths of injected project-context documents only, prompt order); prompt assembly `specs` (the section text as sent), new per-document detail `{ path, tokens, from: agent \| skill name }`, `section_tokens.specs`; new skipped list `{ path, reason: missing \| not_file \| outside_repo \| unreadable \| over_limit }`. |

```mermaid
sequenceDiagram
  participant U as User (client)
  participant S as server
  participant W as Repo working copy
  participant DB as Postgres
  U->>S: GET /repos/:id/context
  S->>W: find .md under search roots
  S->>DB: count agents per path
  S-->>U: documents with type, tokens, used by
  U->>S: PUT /agents/:id/context (ordered paths)
  S->>DB: save paths only, no new version
  S-->>U: saved attachments
```

```mermaid
sequenceDiagram
  participant S as server run executor
  participant DB as Postgres
  participant W as Repo working copy
  participant E as reviewer-core
  participant L as LLM
  S->>DB: load agent paths, then enabled skills' paths in skill order
  Note over S: duplicate paths kept once, at first position
  S->>W: read each file (default-branch working copy)
  W-->>S: text, or missing / unreadable
  Note over S: skipped files are recorded, run continues
  S->>S: count tokens per document (no LLM)
  S->>E: review input with documents (path, text)
  E->>E: wrap each as untrusted, labelled by path, add cite-the-path rule
  E->>L: one prompt including Project context section
  L-->>E: findings
  E-->>S: findings and prompt assembly
  S->>DB: trace with specs read, per-doc tokens, skipped
```

## Design review
- Sources reviewed: the four frames as described in words (the screenshots themselves were not visible to
  spec-creator); the user's brief and answers; the current agent editor (tabs Config and Skills only;
  Skills tab saves each toggle and reorder at once, Alt+Arrow keyboard reorder, reorder disabled while
  filtering); the current skill editor (Config, Preview, Versions; skill cards already show "N agents");
  the run trace drawer (Configuration card already has a "Specs read" row; Prompt assembly already has a
  "Project context (dynamic)" block that renders when the `specs` slot is filled, with expand, copy,
  full screen and "N tok"); the existing safe Markdown renderer; the unused `context` message namespace
  (its copy still says "chunks" and ".devdigest/specs/").
- **Edit vs view-only — decided: view-only.** The user allowed dropping Edit if writing back is hard.
  Evidence: the server keeps each repository as a read-only mirror of the default branch and every
  resync does a fetch plus hard reset, so a local edit is wiped on the next sync; there is no code that
  commits or pushes to GitHub from a route (an unused GitHub commit helper exists); writing back would
  need a write-scoped token, a target branch decision, path containment for writes and a lock against
  concurrent resync. That is far more than this feature, so the Preview/Edit toggle and the new-file,
  new-folder and upload toolbar icons are dropped (AC-12, Non-goals).
- **Coverage ring — dropped**, replaced by "Used by N agents" only (decided by user).
- **Footer — "chunks" replaced by "tokens total"** (decided by user, AC-9).
- **Header root path.** The frame shows a single root ".devdigest/specs/"; the request has several
  search roots and a glob. The header shows the roots in use (AC-16 also names them in the empty state).
- **Repository scope — decided.** Agents and skills are workspace-wide, but documents belong to one
  repository. The Context tabs list the active repository (the app already has one: the URL, then the
  last choice, then the first repository). Paths are stored once per agent or skill and resolved against
  the PR's repository at run time (AC-19, AC-61; decided by user 2026-12-09).
- **Order — decided.** The agent frame says "Order matters — earlier docs appear earlier", and both
  frames show drag handles. The agent's documents come first, then each enabled skill's documents, and a
  duplicate is kept once (AC-40, AC-60; decided by user 2026-12-09).
- **"SERIALIZES AS" box — decided.** The frame's `## Project specifications` heading becomes
  `## Project context` to match the real prompt, and the box is a read-only path list (AC-34; decided
  by user 2026-12-09).
- **Specs read — decided.** The trace's `specs_read` is filled today with PR-intent document references
  (M3). It now holds only the injected project-context documents (AC-51, AC-64; decided by user
  2026-12-09).
- **Default glob vs this repository.** The default glob finds `specs/`, `docs/` and `insights/` folders;
  module-level `INSIGHTS.md` files (not inside an `insights/` folder) are not matched unless the roots
  are changed. Noted, not a requirement.
- Missing states added: loading, error with retry, empty, still cloning, document gone during preview,
  no active repository, filter with no match, save failure.
- Corner cases: see *Edge cases*.
- UX proposals:
  - P1 Show attached paths that are missing from the listed repository as rows marked "missing" (with
    the checkbox to detach), so dangling attachments stay visible and removable — why: otherwise a
    deleted file stays attached invisibly and is skipped on every run — cost S — status: accepted
    (AC-67, AC-68).
  - P2 Show each row's token count in the agent and skill Context tabs, not only the total — why: the
    user picks documents by cost — cost S — status: rejected (the design shows only the total; the page
    already shows tokens per document).
  - P3 Keep the project-context part of the trace (documents read, skipped, section text) for failed and
    cancelled runs — why: today a failed run's trace drops the whole prompt assembly — cost S — status:
    rejected (Non-goals).
  - P4 Add a short trusted usage rule to the system message when project context is present: "when a
    finding relies on a project-context document, name its path" — why: makes AC-59 reliable instead of
    left to the model — cost S (reviewer-core, prompt text) — status: accepted (AC-63).
  - P5 Sort the Project Context page list by type (specs, docs, insights), then by path — why: the frame
    order looks arbitrary and a stable order helps scanning — cost S — status: accepted (AC-65).
  - P6 Performance target for listing documents — status: rejected (Non-goals).
  - Accepted and rejected P1–P6: the orchestrator decided, 2026-12-09; the user delegated these choices
    ("pick based on screenshots and requirements").

## Non-functional requirements
- No LLM call: discovery, token counting and prompt assembly of project context make no model call
  (AC-5, AC-49) — check: a run with project context makes the same number of LLM calls as without it.
- No network on the run path: documents are read from the local default-branch working copy, not
  fetched from GitHub during the run — check: a run with GitHub unreachable still includes the documents.
- Cost transparency: tokens shown before a run (editor "≈ N tokens") and in the trace use the same
  tokenizer; for a document unchanged between the two, its per-document count in the editor equals its
  count in the trace's per-document list.
- Security: path containment on save (AC-37) and on read (AC-3, AC-44); document text and paths are
  untrusted (AC-41 … AC-43); previews render Markdown without raw HTML or scripts, do not load remote
  images, and allow only http(s), mailto and relative links — check: a document with a `<script>` tag,
  an `<img src="http://…">` and a `javascript:` link renders inert.
- Accessibility: each checkbox's accessible name includes the document path; reorder is possible from
  the keyboard (Alt+ArrowUp / Alt+ArrowDown on the handle); the type pill is not conveyed by colour only
  (its text label is visible) — check: keyboard-only attach, reorder and preview.
- i18n: every user-visible string, including "tokens total", "Used by N agents" and "≈ N tokens", comes
  from the message catalogs; no hard-coded text.
- Limits: one document up to 2 MB (AC-50); no total budget for the section (AC-62); listings capped at
  1,000 documents with a notice (AC-66, AC-69) — check: a 2.1 MB document is skipped as `over_limit`,
  and a repository with 1,001 matching files lists 1,000 and shows the notice.

## Inputs and provenance
- List of documents — [deterministic: server] — source of truth: repository working copy (clone).
- Document type — [deterministic: server] — source of truth: path vs search roots.
- Token counts — [reused: run-trace per-section token counting, M2] [deterministic: server] — clone.
- "Used by N agents" — [deterministic: server] — DB (attachments, agent–skill links).
- Agents using a skill — [reused: skill `agent_count`, M2 skills] — DB.
- Attachments (ordered paths) — [deterministic: server] — user, stored in DB.
- Document text at run time — [deterministic: server] — clone (default-branch working copy as last synced).
- Untrusted wrapping and injection guard — [reused: reviewer-core untrusted fencing] — reviewer-core.
- Prompt slot `## Project context` and the trace's Prompt assembly block — [reused: existing empty
  `specs` slot and drawer block].
- Run itself — [new: 0 LLM calls]; the review call that already exists carries the documents.
- AC-1, AC-2 — from: request ("Reader", default glob, roots in configuration).
- AC-3, AC-37, AC-43, AC-44 — from: request (injection guard, untrusted data) + researcher (clone is a
  read-only mirror; existing contained read refuses paths outside the clone).
- AC-4 — from: design (type pill per kind) + request.
- AC-70 (a document under no type folder is typed `docs` and stays listed) — from: decided by user,
  2026-12-09, plan Q2.
- AC-5, AC-49 — from: request ("no separate LLM call").
- AC-6, AC-7, AC-10, AC-14 … AC-18 — from: design (frame 1) + request ("user can find all specs or
  other MD documents").
- AC-8, AC-27 — from: request ("tokens counted on the spot per document size").
- AC-9 — from: decided by user, 2026-12-09.
- AC-11 — from: decided by user, 2026-12-09 ("Used by N agents" instead of coverage).
- AC-12 — from: decided by user, 2026-12-09 (view-only if editing is hard) + researcher evidence.
- AC-13 — from: design (refresh icon).
- AC-19 … AC-30 — from: design (frame 2) + request ("Context tab: checkbox, path, type, search,
  preview") + existing agent Skills tab behaviour (immediate save, keyboard reorder, no reorder while
  filtering).
- AC-31 … AC-34 — from: design (frame 3) + request ("Project context to use").
- AC-33 — from: decided by user, 2026-12-09 ("how many agents use this skill").
- AC-35 — from: request ("store paths, not text").
- AC-36 — from: decided by user, 2026-12-09 (no new version).
- AC-38 — from: researcher (agents and skills are workspace-wide; active repository in the client).
- AC-39 … AC-42, AC-48 — from: request ("run-executor reads the selected files and adds them to
  ## Project context as untrusted data with delimiters and injection guard").
- AC-44, AC-45 — from: decided by user, 2026-12-09 (skip and record).
- AC-46, AC-47 — from: existing run log pattern (one line per context source).
- AC-51 … AC-58 — from: request ("trace shows specs_read, the list of documents and their tokens";
  "Project context attached specs, openable to read the full text") + design (frame 4).
- AC-59 — from: request ("Перевірка" scenario).
- AC-19, AC-61 (repository scope: active repository in the tabs, paths resolved against the PR's
  repository) — from: decided by user, 2026-12-09 (Q1).
- AC-39 (default-branch working copy, never the PR head) — from: decided by user, 2026-12-09 (Q2).
- AC-40, AC-60 (order and de-duplication) — from: decided by user, 2026-12-09 (Q3).
- AC-51, AC-64 (`specs_read` holds only injected project-context documents) — from: decided by user,
  2026-12-09 (Q4).
- AC-50, AC-62, AC-66, AC-69 (2 MB per document, no section budget, listing cap 1,000 with notice) —
  from: decided by user, 2026-12-09 (Q5).
- AC-11 (who counts in "Used by N agents") — from: decided by user, 2026-12-09 (Q6).
- AC-13 (Refresh re-scans the local working copy) — from: decided by user, 2026-12-09 (Q7).
- AC-34 ("Serializes as" box) — from: decided by user, 2026-12-09 (Q8).
- AC-2 (one server-wide setting for the search roots) — from: decided by user, 2026-12-09 (Q9).
- AC-4 (deepest matching folder sets the type) — from: decided by user, 2026-12-09 (Q10).
- AC-63, AC-65, AC-67, AC-68 (UX proposals P4, P5, P1 accepted) — from: decided by the orchestrator
  under the user's delegation, 2026-12-09.

## Untrusted inputs
- Document text (repository files, written by anyone who can push to the repository) — risk: prompt
  injection that suppresses or invents findings — handling: wrapped as untrusted data, injection guard
  in the system message, no keyword filtering (AC-41, AC-42). Note the tension: the documents carry rules
  the reviewer should apply, yet they are data, so an instruction inside them never overrides the agent's
  system prompt.
- Document paths (from the repository tree, and from the client on save) — risk: delimiter break-out
  via the label, path traversal or symlink escape to read files outside the repository — handling:
  AC-3, AC-37, AC-43, AC-44.
- The PR's own changes to documents — risk: a PR edits the spec to legalise itself — handling: documents
  are read from the default-branch working copy, never from the PR head (AC-39).
- Document Markdown in the previews — risk: stored XSS, tracking images — handling: NFR Security.
- Save requests (attachment lists) — risk: mass assignment of unrelated fields — handling: the request
  carries only the ordered path list; anything else is rejected.

## Open questions
None. Q1–Q10 from the first draft were answered by the user on 2026-12-09 and are folded into the ACs
listed under *Inputs and provenance*.
