# 0002 — DocFetcher: SSRF-safe web fetch with Node built-ins only
**Status:** accepted
**Date:** 2026-11-29

## Context
The intent layer reads arbitrary URLs from PR text (`web_doc` sources, e.g. Notion or Google Docs links). The URL is attacker-controlled, so a naive `fetch` is an SSRF vector (cloud metadata, localhost, internal hosts, DNS rebinding, redirects). We want no new dependency.

## Decision
`NodeDocFetcher` (`server/src/adapters/doc-fetcher/index.ts`), behind the `DocFetcher` port in `vendor/shared/adapters.ts`, wired only in `platform/container.ts`, with `MockDocFetcher` for tests:
- `node:http`/`node:https` with a custom `lookup` that resolves with `all: true` and refuses the connection if any returned address is blocked, so the check happens at connect time (closes DNS rebinding).
- IP-literal hosts are checked before the request, because Node skips `lookup` for them.
- Redirects are followed manually, at most 3, and every hop is re-validated (scheme, port, login host, IP, lookup).
- Only `http`/`https`, ports 80 and 443; `accounts.google.com` and `login.*` hosts and 401/403 map to `requires_auth`.
- No cookies or auth headers, `Accept-Encoding: identity`; the 1 MB cap stops reading and marks `truncated`; a 5 s timeout calls `req.destroy()` (a real abort); content types limited to html/xhtml/plain/markdown; under 200 extracted chars is `no_readable_content`.
- IP policy (`ip-policy.ts`) fails closed (unparseable means blocked). Blocked IPv4: `0/8`, `10/8`, `127/8`, `100.64/10`, `169.254/16`, `172.16/12`, `192.168/16` and everything `>= 224` (multicast, reserved, broadcast). Blocked IPv6: `::`, `::1`, `fc00::/7`, `fe80::/10`, `ff00::/8`, and the embedded IPv4 is checked for IPv4-mapped (`::ffff:a.b.c.d`), IPv4-compatible, NAT64 `64:ff9b::/96` and 6to4 `2002::/16`.
- HTML to text (`html-to-text.ts`) uses linear regexes on input capped at 1 MB.
- `fetchText` never throws; failures are a fixed `DocFetchFailure` code mapped to a fixed reason string (`server/src/modules/intent/resolvers.ts:66-77`).

## Consequences
- No new dependency, and tests inject the lookup, policy and ports (`server/test/doc-fetcher*.test.ts`).
- Some legitimate sites on other ports or behind login or JS rendering are reported as missing context, not read.
- The policy is a hand-written blocklist; new special-purpose ranges need an explicit edit.
- `fetchText` follows hostnames only through the validating `lookup`; a proxy or custom agent would bypass it and must not be added without re-checking this design.
- The GitHub token is not used here; cross-repo GitHub reads are a separate accepted risk ([../intent-layer.md](../intent-layer.md#security-notes)).
