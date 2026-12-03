# M3 — Smart Diff
**Status:** done (pending review)
**Affected modules:** server · client · e2e · docs

## Goal
On the PR page's **Files changed** tab, files are grouped by role, core → tests → wiring → docs →
boilerplate, so the reviewer reads the substance first and skims lock files last. The results of
the latest review appear inside the diff:
- a count on each group header of how many of its files have findings;
- a dot on each file card that has findings;
- the finding card under the code line it refers to.

The reviewer reads code and explanation in one place instead of switching to **Agent runs**.

## Scope
- In:
  1. **Classifier (pure, server).** `classifyFile(path): SmartDiffRole` lives in
     `server/src/modules/smart-diff/`. It does no I/O, uses no Fastify and makes no LLM call, so it
     can be imported on its own (L08 will reuse it as a filter before prompt assembly). The rules and
     the role order are kept in one file, `constants.ts`. The rules are checked in this order and the
     **first match wins**:

     | Order | Role | Patterns |
     |---|---|---|
     | 1 | `boilerplate` | `*.lock`, `pnpm-lock.yaml`, `package-lock.json`, `yarn.lock`, `**/dist/**`, `**/build/**`, `**/__snapshots__/**`, `*.snap`, `*.generated.*`, `*.min.js` |
     | 2 | `tests` | `**/*.test.ts(x)`, `**/*.it.test.ts`, `**/*.spec.ts`, `**/test/**`, `**/tests/**`, `**/__tests__/**`, `e2e/**` |
     | 3 | `wiring` | `index.ts` / `index.js` (barrels), `*.config.*`, `tsconfig*.json`, `.eslintrc*`, `.env*`, `docker-compose*.yml`, `.github/**`, `.claude/**` |
     | 4 | `docs` | `**/*.md`, `docs/**`, `README*`, `CHANGELOG*`, `LICENSE` |
     | 5 | `core` | everything else |

     Some paths match more than one rule. These cases are pinned in the classifier's table test:
     - `src/__tests__/__snapshots__/x.snap` → `boilerplate`. The snapshot rule runs before the tests rule.
     - `.claude/skills/security/SKILL.md` → `wiring`. This markdown configures agent behaviour, so
       the `.claude/**` rule runs before the docs rule.
     - `e2e/README.md` → `tests`. This is **deliberate**: docs about the e2e suite belong with the
       suite, so the order above is kept.

     Glob matching uses small regexes in the module. No new dependency is added.
  2. **Route `GET /pulls/:id/smart-diff`** → `SmartDiffResponse`.
     - Files come from the stored `pr_files` rows. The route makes no GitHub call and no LLM call.
     - Findings come from the **latest review per agent**: for each `agent_id`, the newest review
       with `kind = 'review'`. Dismissed findings are included.
       - The pure helper `latestFindingsPerAgent` makes this choice.
       - The client applies the same rule to the data from `usePrReviews`, so counters and inline
         cards always agree.
     - The response always contains five groups in role order. A group with no files has an
       empty `files` array.
     - Each file carries `finding_lines`: the unique `start_line` values of its selected findings,
       sorted ascending.
     - `split_suggestion = { too_big: false, total_lines: Σ(additions + deletions), proposed_splits: [] }`.
     - `pseudocode_summary` is left unset.
     - If the PR is not in the workspace, the route returns 404.
     - Grouping works before the first review; `finding_lines` is then empty for every file.
  3. **Grouped Files changed tab (client).**
     - **Order toggle.** A segmented **Smart order / Original order** control (two `Chip`s with
       `aria-pressed`). Smart order is the default. Original order renders today's flat list in
       GitHub order.
     - **Group header**, rendered only for groups that have files:
       - a role colour square, the role label and a one-line role description;
       - on the right, `● N` (the number of files in the group with findings, *not* the number of
         findings), then `N files`;
       - built as a clickable `div` row containing a real `<button aria-expanded>`;
       - sticky to the top while its group scrolls.
     - **Collapse.** `docs` and `boilerplate` start collapsed; the other groups start open. Inside
       an open group, files follow the existing `AUTO_EXPAND_MAX_LINES` rule.
     - **Empty state.** Before any review exists, the tab shows a "no review yet" note and no
       counters.
  4. **Findings in the diff (client).**
     - **File card.** A file with findings shows a dot next to its path, with no number. This dot
       is separate from the existing GitHub comment counter.
     - **Code line.** A finding is attached under the line keyed `RIGHT:${start_line}`, through
       `keysForLine` / `partitionThreads`.
       - The line gets a severity colour bar on the left.
       - It gets a label on the right: CRITICAL → `blocker`, WARNING → `warning`,
         SUGGESTION → `suggestion`, INFO → `info`.
       - Colours come from `SEV` in `vendor/ui`. No new palette.
     - **Finding card.** Under the line, the same `FindingCard` the Agent runs tab uses shows the
       severity, title, rationale, suggested fix and **Accept / Dismiss**.
       - The card moves to `client/src/components/finding-card/` so that both features can import it.
       - It can be collapsed to one line.
       - Accept and Dismiss call `useFindingAction` and change the finding's state.
     - **Line not in the patch.** A finding whose line is not in the patch is shown in a block at
       the end of the file. It never disappears.
     - **Comment toggle.** The existing comment toggle hides and shows both GitHub comments and
       finding comments.
       - It starts **shown** when the PR has findings and hidden otherwise, which is today's default.
       - It is visible whenever there are comments or findings.
     - **After a run.** When a review run finishes, the smart-diff query is invalidated, so
       counters and dots update without a page reload.
     - Findings also appear inline in Original order.
  5. **i18n.** All labels come from `client/messages/en/prReview.json`, under the `smartDiff` key:
     - role labels and descriptions (adds `testsLabel` and `docsLabel`);
     - the order toggle;
     - the count of files with findings;
     - the empty state;
     - the line labels.
  6. **Seed + e2e.**
     - Seeded demo PR #484 has patched files in all five roles, including `pnpm-lock.yaml`, and one
       review whose findings land on added core lines. One of those findings points at a line
       outside the patch.
     - e2e flow `12-pr-smart-diff` covers group order, collapsed boilerplate, the counter, the dot,
       the inline finding and Original order.
- Out:
  - `pseudocode_summary` (per-file LLM summaries);
  - real split suggestions;
  - repo-intel file-rank ordering inside a group;
  - per-repo custom classification rules;
  - classifying files with an LLM;
  - changes to the Agent runs tab, beyond `FindingCard` moving to a new import path.

## Contracts
`@devdigest/shared`: edit the server copy, then sync it to the client copy with
`rsync -a --delete server/src/vendor/shared/ client/src/vendor/shared/`.

| Schema / route | Change |
|---|---|
| `SmartDiffRole` (`contracts/brief.ts`) | `z.enum(['core','wiring','boilerplate'])` → `z.enum(['core','tests','wiring','docs','boilerplate'])` |
| `SmartDiff`, `SmartDiffGroup`, `SmartDiffFile`, `SmartDiffResponse` | Shape unchanged |
| `GET /pulls/:id/smart-diff` | New. Returns `SmartDiffResponse`: five groups in role order, `finding_lines` from the latest review per agent. 404 if the PR is not in the workspace. |

No DB migration.

## Acceptance criteria
P1 (blocks hand-in):
- [ ] The Files changed tab of an open PR shows the groups in the order core → tests → wiring →
      docs → boilerplate, each with its role label and file count.
- [ ] The lock file is classified as boilerplate, and docs and boilerplate are collapsed when the
      page opens.
- [ ] After Run review, each group header shows the number of its files that have findings.
- [ ] A file card with findings shows a dot.
- [ ] In an expanded file, the finding card under the right line shows severity, title and
      rationale.
- [ ] The Original order toggle restores GitHub's order.
- [ ] An open PR describes the implementation and links a demo video.

P2:
- [ ] Patterns and role order live in one constants file. A unit test checks the classifier
      against a path → role table, including the three ambiguous cases above.
- [ ] The route's response passes `SmartDiff.parse`. The enum is extended in both `brief.ts`
      copies, and the copies stay identical.
- [ ] Viewing Smart Diff makes no model call, and grouping works before the first review. A route
      test asserts that the mock LLM is not called.
- [ ] A line with a finding has a severity colour bar and label.
- [ ] Inline Accept / Dismiss change the finding's state.
- [ ] A finding whose line is outside the patch appears in an end-of-file block.
- [ ] Finding comments hide with the same toggle as GitHub comments.
- [ ] The PR description lists the subagents used and what plan-verifier found.

P3:
- [ ] The group header sticks to the top while scrolling.
- [ ] A finding comment can be collapsed to one line.
- [ ] Before any review, the tab shows a "no review yet" empty state instead of zero counters.
- [ ] Counters and dots update after Run review without a page reload.
- [ ] Group names and other labels come from `prReview.json` under `smartDiff`.

## Notes
- Implementation plan: [M3-smart-diff.plan.md](M3-smart-diff.plan.md)
- **Decisions confirmed while specifying (2026-12-01):**
  - findings come from the latest review per agent, so a multi-agent Run review shows every
    agent's findings;
  - empty groups are hidden on the client, while the server always returns all five;
  - the comment toggle starts shown when findings exist;
  - `e2e/README.md` → tests, on purpose;
  - `dist/` and `build/` match at any depth (`**/dist/**`, `**/build/**`), so `server/dist/app.js` is
    boilerplate in this multi-module repo. `docs/**` and `e2e/**` stay anchored at the repo root.
- **Existing pieces to reuse:**
  - `latestReviews` (`reviews/repository/review.repo.ts:142`) picks a single newest review per
    PR, so it does not fit the per-agent rule; `reviewsForPull` (`:50-66`) does.
  - `getFileRankFor` (repo-intel) is kept for a later in-group ordering. It is not used here.
- The seeded PR #482 has no patches, so the e2e flow uses a new seeded PR #484.
- A separate real test PR in the fork (new dependency → `pnpm-lock.yaml`, a core change with a
  flaw, a test, a config/barrel file, a `.md` file) is used for the demo video.
