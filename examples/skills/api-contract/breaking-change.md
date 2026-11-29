---
name: breaking-change
description: >
  Flag changes or removals in a public API contract (route, method, path or query
  param, request field, enum value, type, status code, error shape, auth) that
  existing clients cannot absorb without a code change.
type: rubric
---

A client deployed yesterday keeps sending yesterday's requests and parsing
yesterday's responses. For every route, schema and exported type the diff
touches, ask: "does a client that has not changed still work?" If not, it is a
breaking change.

#### Flag these
- **Route or method** renamed, removed or moved (`/users/:id` → `/accounts/:id`,
  `PUT` → `PATCH`).
- **Path parameter** renamed or retyped. A rename keeps the URL shape but breaks
  OpenAPI-generated SDKs and clients that pass named params; a type change
  (`:id` uuid → int) breaks every caller.
- **Request input** renamed (`customer_id` → `customerId`), removed, newly
  required, or narrowed (stricter regex, smaller max, an enum value dropped).
  A renamed field fails validation or is silently ignored.
- **Status code** changed on an existing outcome (`201` → `200`, `404` → `200`
  with `null`, `400` → `422`). Clients branch on these.
- **Error body** reshaped (`{ error }` → `{ code, message }`) or error codes
  renamed.
- **Auth or limits** tightened on an existing route: new scope, new required
  header, lower rate limit, changed pagination defaults.
- **Exported SDK types** renamed, removed or made stricter in the package entry
  point.

#### Severity
**CRITICAL** — a public surface breaks with no new version (`/v2`, new package
major) and no deprecation window where the old form still works.
**WARNING** — you cannot tell whether external clients exist, or the change is
versioned but the old route is removed in the same PR.
**SUGGESTION** — the break is internal-only and every caller is updated in the
diff, but the PR does not say so.

#### Good / Bad
```ts
// Bad: the param, a body field and the status code change in place on v1
app.post('/v1/users', async (req, reply) => {
  const { fullName } = Body.parse(req.body); // was full_name
  return users.create(fullName);              // was reply.status(201)
});

// Good: v1 keeps its contract; the new shape lives on v2
app.post('/v1/users', createUserV1);           // full_name, 201 — unchanged
app.post('/v2/users', createUserV2);           // fullName, 201
```

#### What not to flag
Adding a route, an optional request field, a response field or an enum value
clients need not handle; loosening validation; renaming internal variables,
private helpers or DB columns that map back to the same API field. Cite the
schema or route line that changed and name the client-visible effect.
