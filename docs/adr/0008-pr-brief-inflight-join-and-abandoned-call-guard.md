# 0008 — PR Brief joins a running generation without counting it, and refuses retries after a timeout until the call settles
**Status:** accepted
**Date:** 2026-12-10

## Context
`POST /pulls/:id/brief` is synchronous and rate-limited (10 a minute) because every call is billed. Two tabs, a double click
or a retry can ask for the same PR while a generation runs. Separately, the wait stops after 60 seconds, but the provider
call has no abort: it may still be running and billing after the request has failed.

## Decision
- `BriefService` keeps one in-flight promise per PR. A second `generate` for the same PR returns that promise instead of
  starting another call (`server/src/modules/brief/service.ts:72-80`); the entry is registered synchronously so callers
  dedupe.
- A request that joins is exempt from the rate limit: the route's `allowList` is `brief.isGenerating(id)`, so only a request
  that starts a new generation counts (`routes.ts:67-79`). The id is not validated at that point; it is only a map key.
- When the 60 s wait times out, the still-running provider call is remembered in an `abandoned` map until it settles. While
  an entry exists, a new generation for that PR fails at once with `timeout` and logs `abandonedCallPending`, instead of
  paying for an overlapping call (`service.ts:127-130, 197-207`).
- Both maps are in process memory.

## Consequences
- Double clicks and several tabs cost one call and cannot exhaust the rate limit.
- After a timeout the user cannot retry until the earlier call finishes; the same `timeout` message is shown, so the cause
  is not distinguishable in the UI (only in the log line).
- State is per process: with several API instances dedupe and the guard apply per instance only. The deployment is a single
  local API today.
- The call is not cancelled; its tokens are still spent, but its result is discarded.
