# 0007 — PR Brief is cached per PR with the head SHA inside the JSON; regenerate is manual
**Status:** accepted
**Date:** 2026-12-10

## Context
A brief costs a paid model call, so it must not be generated on page open or on every push. The PR's head moves as commits
are added, so a stored brief can describe an older state. The same shape (one stored document per PR, staleness by SHA)
already exists for the PR intent.

## Decision
- One row per PR in `pr_brief(pr_id primary key, json)`, upserted on `pr_id`
  (`server/src/modules/brief/repository.ts`, `server/src/db/schema/reviews.ts:105`). The JSON is a `PrBriefRecord` and
  carries `head_sha`, model, tokens, cost, `inputs`, `spec_paths` and `dropped`.
- The head SHA is read after the model call, so the stored SHA is the one the PR had when the brief was saved
  (`service.ts:163-165`).
- `GET` compares `brief.head_sha` with the stored pull's head SHA: equal is `ready`, different is `stale`. A stale brief stays
  visible with an "Outdated" notice and a Regenerate button. Nothing regenerates a brief automatically.
- Stored JSON is parsed against the current contract on read; a row that no longer parses is treated as no brief
  (`service.ts:59-65`).
- Only `POST` calls a model.

## Consequences
- No extra column or migration when the record gains fields; an incompatible old row degrades to "no brief" instead of
  failing.
- The JSON cannot be queried by SHA or model in SQL without JSON operators.
- A user pays for a regeneration only by clicking it; the cost is a stale brief until they do.
- Staleness is judged against the pull row held in the database, not live GitHub, so it is as fresh as the last PR
  refresh.
