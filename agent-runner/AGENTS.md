# agent-runner/ (`@devdigest/agent-runner`) — AGENTS.md

CI runner: runs one DevDigest review agent inside **another repo's** GitHub Actions.
`ncc` bundles it with `reviewer-core` and the shared contracts into `dist/index.js`.
Project map: [../AGENTS.md](../AGENTS.md)

## Stack
TypeScript 5.9 · Zod 3.25 · yaml 2 · `@vercel/ncc` 0.38 · Vitest 2

## Commands (pnpm)
- `pnpm test` — hermetic; stubbed LLM and `fetch`. `bundle.test.ts` builds the real bundle and runs it against a local stub
- `pnpm typecheck` — needs `node_modules` in `../reviewer-core` (`npm ci`) and `../server` (`pnpm install`)
- `pnpm build` — writes `dist/` (gitignored)

## Map
- `src/index.ts` — entry point; only calls `main()`
- `src/main.ts` — env in, exit code out; the only place that logs
- `src/config.ts` — env checks, before any network call
- `src/run.ts` — `runCi`, the pipeline; every side effect is injected
- `src/manifest.ts` · `src/skills.ts` · `src/context.ts` — read `.devdigest/` and the PR event
- `src/devdigest-files.ts` — the only way to read a file from `.devdigest/`; rejects links that lead outside it
- `src/diff.ts` — diff parser, generated-file filter, path decoding
- `src/body.ts` — review body: what was not covered, and GitHub's size limit
- `src/github.ts` · `src/artifact.ts` · `src/redact.ts` — REST calls, `devdigest-result.json`, secret redaction

## Conventions
- **Fail closed.** Any error means exit 1, no post and no result file. A failed post is the one exception: the result file is already written.
- **Reading `process.env` is right here.** The `SecretsProvider` rule covers `server/` only; CI env vars are the only channel this process has.
- **Say what was not checked.** A file or finding that drops out must show up in the review or the log.
- Everything from the PR is hostile: title, body, diff content **and file paths**. The engine fences the body and diff but not `task`, so `run.ts` fences the title.

## Do not touch
- Do not bypass `reviewPullRequest`: it holds the `groundFindings` gate, the fences and the injection guard.
- Do not take the review event or exit code from `review.verdict`. They come from grounded findings plus `ci_fail_on`.
- Do not add an "is this the main module?" check to `index.ts`. When it guesses wrong, CI passes without a review.
- Do not widen the ignore list in `diff.ts`. Whatever it drops is never reviewed.
- Do not log outside `main.ts`, which redacts secrets and keeps each error on one line.

## Read when…
- **Read [README.md](README.md) when** you need the env vars, exit codes or what to ship to a target repo.
- **Read [../reviewer-core/README.md](../reviewer-core/README.md) when** changing how the engine is called.
- **Read [../TESTING.md](../TESTING.md) when** adding or moving a test here.
- **Read [INSIGHTS.md](INSIGHTS.md) before** a non-trivial change; record new lessons via the
  [engineering-insights](../.claude/skills/engineering-insights/SKILL.md) skill.
