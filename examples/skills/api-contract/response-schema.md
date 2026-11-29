---
name: response-schema
description: >
  Flag changes to what an existing endpoint returns: renamed keys (including
  snake_case to camelCase), changed types or units, new nullability, removed
  fields, array/object swaps and reshaped success or error envelopes.
type: rubric
---

Clients parse responses by key and by type. A response that still returns
`200` but with different keys is the most common silent break: nothing errors on
the server, and the client reads `undefined`. For every response the diff
touches, compare the old shape with the new one field by field.

#### Flag these
- **Renamed keys**, including casing-only renames (`created_at` → `createdAt`,
  `total` → `totalCents`). To a client a rename is a removal plus an addition.
- **Removed fields**, or fields no longer included on some code path.
- **Type or unit changes**: `string` → `number`, ISO date → epoch, dollars →
  cents, `id` as number → string. A unit change without a rename is the worst
  case: the client keeps reading the key and gets a wrong value.
- **Nullability / optionality**: an always-present field becomes nullable or may
  be omitted.
- **Structure swaps**: `[...]` → `{ items: [...] }`, an object flattened or
  nested, a scalar replaced by an object.
- **Envelope changes**: adding or removing a `data` wrapper, changing pagination
  keys, reshaping the error body (`{ error }` → `{ code, message }`).
- **Enum values** renamed or removed in a response field.

#### Severity
**CRITICAL** — a field existing clients read is renamed, removed, retyped or
re-unitized on a public endpoint with no new version and no period where the old
key is still returned.
**WARNING** — a field becomes nullable/optional, a new enum value appears in a
field clients switch on, or you cannot tell whether the endpoint is public.
**SUGGESTION** — the response schema and the documented shape (OpenAPI, doc
comment) disagree.

#### Good / Bad
```ts
// Bad: same route, same status, different keys and units
return { id: p.id, priceCents: p.price * 100, createdAt: p.created_at };

// Good: keep the old keys; add the new ones alongside and deprecate the old
return {
  id: p.id,
  price: p.price,             // @deprecated, use priceCents; removed in v2
  priceCents: p.price * 100,
  created_at: p.created_at,
};
```

#### What not to flag
Adding an optional response field; reordering keys; internal type renames that
do not change the serialized JSON; a DB column rename mapped back to the same
response key. Check the serializer or response schema, not just the TypeScript
interface: a renamed interface field is a contract change only if it reaches the
wire.
