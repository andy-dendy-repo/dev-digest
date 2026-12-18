# `@devdigest/web` — the studio (Next.js 15)

The DevDigest UI: import repos, browse pull requests, run and read AI reviews,
and author agents. App Router + React Server/Client components, data via
**TanStack Query** hooks over the Fastify API. (This is the starter surface;
later milestones add the Skills, Memory, Eval, Blast/Brief, multi-agent, CI, and
dashboard screens.)

- **Stack:** Next.js 15 (App Router), React 19, TanStack Query, `next-intl`
  (messages in `messages/<locale>/*.json`), `recharts`, `mermaid`,
  `react-markdown`. UI primitives are vendored under `src/vendor/ui`
  (`@devdigest/ui`) and shared Zod contracts under `src/vendor/shared`
  (`@devdigest/shared`).
- **API base:** `NEXT_PUBLIC_API_BASE` (default `http://localhost:3001`), used by
  `src/lib/api.ts`. Every data hook lives in `src/lib/hooks/*`.
- **Run:** `pnpm dev` (`:3000`). **Test:** `pnpm test` (vitest + jsdom, fetch
  mocked — no API needed). **Typecheck:** `pnpm typecheck`.

## UI route map

Routes (`src/app/**/page.tsx`) and the API surface each leans on (via
`src/lib/hooks/*` → `src/lib/api.ts`):

```mermaid
flowchart TD
  ROOT["/"] -->|"useRepos → GET /repos"| PULLS["/repos/:repoId/pulls<br/>PR list"]
  ONB["/onboarding<br/>add repo"] -->|"POST /repos"| API[("Fastify API")]
  PULLS --> PR["/pulls/:number<br/>review detail<br/>(overview · diff · findings)"]

  AGENTS["/agents"] --> AGENT["/agents/:id<br/>editor (config · skills · context)"]
  SKILLS["/skills<br/>skill cards · create · import"] --> SKILL["/skills/:id<br/>editor (config · preview · versions · context)"]
  CONV["/repos/:repoId/conventions<br/>extract · accept/reject · skill modal"] -->|"creates a skill"| SKILLS
  CTX["/repos/:repoId/context<br/>documents · preview · used by"]
  SETTINGS["/settings/:section<br/>API keys · models"]
  MAR["/multi-agent-review<br/>recent runs · Configure run"] --> MARRUN["/multi-agent-review/:runId<br/>Columns | Tabs · disagreements"]
  PR -->|"Run Review picker, ≥2 agents"| MARRUN

  PULLS -->|"GET /repos/:id/pulls · /repos/:id/index-state"| API
  PR -->|"GET /pulls/:id · /reviews · /pulls/:id/comments<br/>POST /pulls/:id/review · /findings/:id/(accept|dismiss)"| API
  AGENTS -->|"/agents · /agents/:id · /agents/:id/skills"| API
  SKILLS -->|"/skills · /skills/:id · POST /skills/import/preview"| API
  CONV -->|"/repos/:id/conventions(/extract · /skill-draft · /skill) · PATCH /conventions/:id"| API
  CTX -->|"GET /repos/:id/context(/document) · GET|PUT /agents/:id/context · /skills/:id/context"| API
  SETTINGS -->|"/settings · /providers"| API
  MAR -->|"GET /multi-agent-runs · /run-estimates · POST /pulls/:id/review {agentIds}"| API
  MARRUN -->|"GET /multi-agent-runs/:id · /runs/:id/events · POST /findings/:id/(learn|eval-case)"| API
```

Cross-cutting chrome lives in `src/components/app-shell` (nav, breadcrumbs,
`g`-then-key shortcuts). Pages are thin server components: they await `params`,
export `generateMetadata` (titles from `messages/en/<ns>.json › meta`) and render
one client view from colocated `_components/<View>/` folders, each with its own
`*.test.tsx`. `src/app/{loading,error,global-error,not-found}.tsx` cover the
loading, error and 404 states for every route. Client components only receive
the namespaces in `src/i18n/client-messages.ts`; add a namespace there when a
client component starts using it (a test fails otherwise).

## Testing

Component/interaction tests (`*.test.tsx`) run under vitest + jsdom with `fetch`
mocked, so they need neither the API nor a browser. The real browser journeys
(client + API + seeded DB) are covered by the deterministic agent-browser suite
in [`../e2e`](../e2e/README.md) and the `e2e-web.yml` workflow. See
[`../TESTING.md`](../TESTING.md).
