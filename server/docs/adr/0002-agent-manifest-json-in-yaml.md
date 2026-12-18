# 0002 — Agent manifest is written as JSON-in-YAML
**Status:** accepted
**Date:** 2026-12-18

## Context
Export to CI writes `.devdigest/agents/<slug>.yaml`, which the agent-runner reads with its YAML parser and
validates with the shared `AgentManifest` schema. The server has no YAML library, and the plan forbids adding a
dependency to `server/`.

## Decision
The server writes the manifest as pretty-printed JSON (`JSON.stringify(manifest, null, 2)` plus a newline) with a
fixed key order, in a file named `.yaml`. JSON is valid YAML 1.2, so the runner reads it unchanged
(`server/src/modules/ci/generate.ts:59-71`, runner: `agent-runner/src/manifest.ts`). A manifest edited in the wizard
must still be JSON: it is parsed with `JSON.parse` and checked with `AgentManifest.strict()` and provider
`openrouter` before it is committed (`generate.ts:190-207`).

Rejected: adding a YAML serializer to the server for one file.

## Consequences
- No new server dependency; output is deterministic, so identical input gives identical files.
- Users editing the manifest in the preview cannot use YAML-only syntax such as comments; the error message says to
  keep the JSON form.
- One schema (`AgentManifest`, `contracts/eval-ci.ts`) validates both what the server writes and what the runner
  reads.
