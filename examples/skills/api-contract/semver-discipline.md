---
name: semver-discipline
description: >
  Use when a PR changes a public API or published package: decide whether the
  change is major, minor or patch, and flag breaking changes shipped without a
  major bump, a new API version path, or a changelog entry.
type: rubric
---

A version number is a promise about compatibility. Clients pin `^1.4.0` or call
`/v1/...` because they trust that nothing under that version will break them.
Classify the diff's contract changes, then check that the version signal matches.

#### Classify the change
- **Major** (or a new `/vN` path): anything a client must change code for —
  renamed or removed routes, params, fields or exports; changed types, units,
  status codes, error shapes or auth; newly required input; narrowed validation.
- **Minor**: additive and backward-compatible — new route, new optional request
  field, new response field, new export, new enum value clients may ignore.
- **Patch**: no contract change — bug fix that restores documented behaviour,
  performance, internal refactor.

#### Flag these
- A major-class change inside an existing `/v1` route, with no `/v2` and the old
  route removed or altered.
- A major-class change to a published package with only a minor or patch bump in
  `package.json`, or with no version bump at all.
- A contract change with no `CHANGELOG.md` / release-notes entry, or an entry that
  hides a break under "Changed" or "Refactor" instead of "Breaking".
- A version bump that overstates the change (major for an additive change) — it
  forces needless upgrades.

#### Severity
**CRITICAL** — a breaking change ships under the current major version or the
current API version path, with no compatibility layer.
**WARNING** — the change is correctly versioned but has no changelog entry or
migration note, or the bump level is one step too low for an additive change.
**SUGGESTION** — the changelog wording or the bump level could be clearer.

#### Good / Bad
```ts
// Bad: package.json 1.4.0 → 1.4.1, CHANGELOG: "refactor: tidy field names"
export interface Invoice { id: string; amountCents: number } // was `amount`

// Good: package.json 1.4.0 → 2.0.0, CHANGELOG under "Breaking":
//   - `Invoice.amount` renamed to `amountCents` (integer cents). See MIGRATING.md.
export interface Invoice { id: string; amountCents: number }
```

#### What not to flag
Private or `internal`-marked packages, unreleased APIs (`0.x`, behind a flag,
explicitly marked beta), and repos that do not version their API at all — there,
judge the break itself (`breaking-change`), not the missing bump.
