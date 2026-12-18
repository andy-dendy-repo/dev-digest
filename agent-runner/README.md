# @devdigest/agent-runner

The **DevDigest CI runner** — a standalone CLI that runs a DevDigest review agent
inside a *target repository's own CI* (GitHub Actions), entirely outside this
repo's server, its DI graph, and its Postgres instance.

`src/index.ts` is `ncc`-bundled into a single self-contained `dist/index.js`,
embedded as `.devdigest/runner/index.js` in the exported `devdigest/ci` PR, and
executed by the target repo's workflow as `node .devdigest/runner/index.js`.

## What it does

1. **Loads + validates** the checked-in manifest `.devdigest/agents/<slug>.yaml`
   and skill bodies `.devdigest/skills/*.md` from the target repo's working tree
   (validated against `AgentManifest` before use; an unknown key is an error).
2. **Resolves the PR context** (owner / repo / number / title / body)
   from CI env vars + the `pull_request` event payload.
3. **Fetches the PR diff** via the GitHub REST API (native `fetch`, no octokit)
   and drops two generated files, the runner bundle (`.devdigest/runner/`) and
   `.github/workflows/devdigest-review.yml`. Other workflows and the agent config
   are reviewed. The posted review names what it did not cover (up to 20 files per
   kind): skipped, binary and renamed files.
4. **Runs the same `reviewer-core` engine** a local studio review uses —
   `assemblePrompt` / `wrapUntrusted` / `completeStructured` / mandatory
   `groundFindings` gate — via `reviewPullRequest`, with an injected
   `OpenRouterProvider`. The studio also passes intent, callers, the repo map and
   project context; the runner has none of these, so results can differ.
5. **Computes a deterministic verdict** from the *grounded* findings + the
   manifest's `ci_fail_on` (`countBlockers` / `gateTriggered`), never from the
   model's self-reported verdict.
6. **Writes `devdigest-result.json`** (`CiResultArtifact`) — the artifact the
   studio ingests — then **posts** to the PR (`github_review` | `pr_comment` |
   `none`) and **exits non-zero** if the gate triggered `REQUEST_CHANGES` or the
   run failed (see [Exit codes](#exit-codes)).

All orchestration lives in `src/run.ts` (`runCi`), which takes every side effect
(fs, `fetch`, LLM provider, clock, diff retrieval) as an injectable dependency so
it can be unit-tested hermetically. `src/main.ts` checks the environment, wires the
real dependencies and logs the outcome; `src/index.ts` only runs it.

## Requirements — sibling source packages

This package is **not fully self-contained on its own**. It consumes
`reviewer-core` and the shared Zod contracts **as raw TypeScript source** via
`tsconfig.json` path aliases (exactly like the server does — this is intended,
not a workaround; `reviewer-core` emits no JS). To typecheck, test, or build the
runner, these folders **must exist as siblings** in the expected layout:

```
<repo-root>/
├── agent-runner/                      # this package
│   └── tsconfig.json                  # declares the aliases below
├── reviewer-core/
│   └── src/index.ts                   # → @devdigest/reviewer-core
└── server/
    └── src/vendor/shared/
        └── index.ts                   # → @devdigest/shared
```

Path aliases declared in `agent-runner/tsconfig.json`:

| Alias | Resolves to |
|-------|-------------|
| `@devdigest/reviewer-core` | `../reviewer-core/src/index.ts` |
| `@devdigest/reviewer-core/*` | `../reviewer-core/src/*` |
| `@devdigest/shared` | `../server/src/vendor/shared/index.ts` |
| `@devdigest/shared/*` | `../server/src/vendor/shared/*` |

If you lift this module onto a fresh branch or repo, bring `reviewer-core/` and
`server/src/vendor/shared/` along (or re-point the aliases). `pnpm build` (`ncc`)
inlines both packages plus their transitive deps into `dist/index.js`, so the
**shipped bundle** has zero runtime imports from `node_modules/@devdigest/*` — the
sibling requirement is a **build/dev-time** requirement only.

## Commands

```bash
pnpm install        # install deps (yaml, zod + dev tooling)
pnpm typecheck      # tsc --noEmit -p tsconfig.json
pnpm test           # vitest run (hermetic; LLM stubbed, no network)
pnpm build          # ncc build src/index.ts -o dist  →  dist/index.js
```

`dist/` and `node_modules/` are git-ignored — `dist/index.js` is a generated
artifact, regenerate it with `pnpm build`.

### What to ship

`dist/index.js` runs on its own. `dist/300.index.js` is the OpenAI SDK's file-upload
helper, which the runner never loads. The bundle is an ES module, so in a target
repo whose `package.json` says `"type": "commonjs"`, put `dist/package.json`
(`{"type":"module"}`) next to it.

### What the workflow must guarantee

- **Take `.devdigest/` from the base branch, not the PR head.** The runner trusts the
  manifest, the skills and its own bundle. With the PR's copy, the PR can set
  `ci_fail_on: never` or replace the runner. The review points out changes to
  `.devdigest/`, but that doesn't protect the run.
- Don't run it with secrets on PRs from forks.

## Runtime environment (set by the target repo's workflow)

The runner reads these directly from `process.env`. This is the **correct and
only** channel for secrets here: the bundle runs in someone else's CI, where
there is no `SecretsProvider` / DI graph to inject from (see `AGENTS.md`).

| Variable | Required | Purpose |
|----------|----------|---------|
| `OPENROUTER_API_KEY` | yes | LLM credential → `OpenRouterProvider` |
| `GITHUB_TOKEN` | when `post_as` ≠ `none` | fetch the diff + post the review/comment; private repos always need it |
| `GITHUB_REPOSITORY` | yes | `owner/name` of the target repo |
| `PR_NUMBER` | yes¹ | PR to review |
| `GITHUB_EVENT_PATH` | auto (GHA) | `pull_request` event payload (title/body/fork, head SHA) |
| `GITHUB_REPOSITORY_ID` | auto (GHA) | numeric repository id → `repository_id` in the artifact; omitted if unset or not a positive integer |
| `GITHUB_RUN_ID` | auto (GHA) | workflow run id → `run_id` in the artifact; omitted if unset or not a positive integer |
| `DEVDIGEST_DIR` | no | override the `.devdigest` dir (default: `cwd/.devdigest`) |
| `DEVDIGEST_RESULT_PATH` | no | override artifact path (default: `cwd/devdigest-result.json`) |
| `DEVDIGEST_POST_AS` | no | `github_review` (default) \| `pr_comment` \| `none`; any other value is an error |

¹ Falls back to `pull_request.number` from the event payload if `PR_NUMBER` is unset.

Missing variables are reported together, before any network call. Secrets are never
written to `devdigest-result.json` or a posted comment, and `src/redact.ts` removes
them from error messages before they are logged.

## Exit codes

- `0` — review completed; the deterministic gate did **not** request changes.
- `1` — gate triggered `REQUEST_CHANGES`, **or** a hard failure anywhere in the
  pipeline (bad configuration, invalid manifest, a `provider` other than
  `openrouter` (CI agents must use an OpenRouter model), missing skill file, unresolvable CI context, diff-fetch error, or an
  LLM/model-call error). On hard failure the runner posts nothing and leaves no
  result file; one that was already there is removed at the start. If only the
  **posting** fails, the result file stays, because the review itself is valid.

## Known limits

- GitHub refuses PR diffs above 20,000 lines, so the run fails with exit 1.
- Findings on lines that aren't in the diff are dropped by grounding, and so are findings
  on binary files. Dropped findings are logged and the review says how many were
  critical, but they don't fail the run: most are made up, and one made-up CRITICAL
  would otherwise block any PR.
- A deleted or emptied file has no new lines, so the runner grades findings on it by
  their **old** line numbers. Those findings count toward the gate and appear in the
  review text, but get no inline comment. The studio still drops them.
- A later clean run doesn't clear an earlier "Changes requested" review.
- Inline comments can land on the wrong line if someone pushes during a run.

## Invariants (do not break)

Because this package embeds `reviewer-core`'s pipeline into an artifact that
leaves this repo, it must preserve every reviewer-core invariant:

- The `groundFindings()` gate is mandatory — never skip or make it conditional.
  An all-dropped result is a valid zero-finding APPROVE, not an error.
- `wrapUntrusted()` + `INJECTION_GUARD` must cover the PR title, body and diff.
  `assemblePrompt` fences the body and diff; `run.ts` fences the title.
- The posted verdict and exit code come from the **deterministic** gate against
  the manifest's `ci_fail_on`, never the model's self-reported verdict.

See `AGENTS.md` for the rules and `INSIGHTS.md` for gotchas.
