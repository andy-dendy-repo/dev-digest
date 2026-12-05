# `@devdigest/mcp` — DevDigest as MCP tools

A local [MCP](https://modelcontextprotocol.io) server that gives a coding agent five DevDigest
tools: list the reviewer agents, review a pull request, read findings, read a repository's
conventions, and map a pull request's blast radius.

It is an **HTTP client of the DevDigest API** on `:3001`. It imports no server source, opens no
database connection, and contains no review logic; everything it can do, the API can already do.

---

## Register it

The repository ships [`.mcp.json`](../.mcp.json), so in Claude Code opened at the repo root the
server is already configured:

```json
{
  "mcpServers": {
    "devdigest": {
      "command": "npm",
      "args": ["--prefix", "mcp", "run", "--silent", "start"],
      "env": { "DEVDIGEST_API_URL": "http://127.0.0.1:3001" }
    }
  }
}
```

Then:

```bash
./scripts/dev.sh --no-client     # API + seeded demo data on :3001
```

The tools work only while that API is running; each one says so by name if it is not.

`--silent` matters: stdout is the JSON-RPC channel, and an npm banner in front of the stream
breaks the connection.

## Environment

| Variable | Default | What it does |
|---|---|---|
| `DEVDIGEST_API_URL` | `http://127.0.0.1:3001` | The API to talk to. **Loopback only** — the API has no authentication. |
| `DEVDIGEST_MCP_REQUEST_TIMEOUT_MS` | `15000` | Per-request timeout for ordinary calls. |
| `DEVDIGEST_MCP_STALL_MS` | `20000` | How long a silent event stream is tolerated before the run's status is re-checked. |
| `DEVDIGEST_MCP_MAX_CHARS` | `40000` | Upper bound on one tool's output. |

## The tools

| Tool | Does | Costs money |
|---|---|---|
| `list_agents` | The workspace's reviewer agents, with their descriptions and models. | no |
| `run_agent_on_pr` | Starts a review, **waits for it**, returns verdict and findings. | **yes** |
| `get_findings` | Verdict and findings of a run that already happened. | no |
| `get_conventions` | The house rules DevDigest extracted from a repository. | no |
| `get_blast_radius` | What a pull request can break: changed symbols, their callers (`file:line`), endpoints and crons. Same data as the Overview tab's Blast radius block (`GET /pulls/:id/blast`). | no |

Identify things the way a human does: `repo: "acme/payments-api"`, `pr: 482`,
`agent: "Security Reviewer"`. No uuids on the way in.

Contracts in full: [`../specs/M4-devdigest-mcp.md`](../specs/M4-devdigest-mcp.md).

### How `run_agent_on_pr` waits

`POST /pulls/:id/review` is fire-and-forget: it returns a `run_id` and an empty `reviews` array.
Rather than make the agent poll, the tool waits — by following `GET /runs/:id/events`, which is
the one route exempt from the API's 120 requests/minute limit (the web UI polls that same bucket
every 4 s while a PR page is open). The stream carries no terminal event, so the authoritative
status always comes from `GET /pulls/:id/runs` afterwards; if the stream never opens, the wait
falls back to polling every 3 s.

If `wait_seconds` (default 120) runs out, the tool returns the `run_id` and says to call
`get_findings` with it. The review keeps going; nothing is charged twice.

## Working on it

```bash
npm ci
npm run typecheck     # the build
npm run layercheck    # the package's own boundaries
npm test              # hermetic: stubbed fetch + one real spawned process
npm run test:it       # contract test against a live API; self-skips without one
```

The rules for changing this package — and why stdout, zod 4 and the HTTP boundary are the way
they are — are in [AGENTS.md](AGENTS.md).

## Architecture

```
Claude Code ──stdio──► mcp/ (its own process)         Fastify API :3001        Postgres
                        │                                    │                     │
          main.ts ──────┤ composition root                   │                     │
          tools/*.ts ───┤ schema ⇄ API call ⇄ concise output │                     │
          api/client.ts ┴─ the only fetch ────HTTP──────────►│──► service ──► repo ─┘
```

The boundary between this adapter and the business logic is the HTTP contract — the same one the
web client in `client/` uses. That is what makes "it cannot reach the database" a fact rather
than a promise: over HTTP, the repositories are simply not addressable.
