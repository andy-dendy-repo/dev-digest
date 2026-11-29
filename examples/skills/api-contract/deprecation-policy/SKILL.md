---
name: deprecation-policy
description: >
  Flag public routes, fields, params and exported types that are removed or
  renamed in one step; require a deprecation period where the old form keeps
  working, is marked deprecated, and has a stated removal date.
type: convention
---

Public contracts are retired in two steps, never one. First the old form is kept
working and marked deprecated; only after the announced window, in a later
release, is it removed. A rename is a removal: it needs the same path.

#### The convention
1. **Keep it working.** The old route still answers; the old request field is
   still accepted (map it to the new one); the old response key is still returned
   next to the new one; the old export is re-exported as an alias.
2. **Mark it deprecated where clients look:**
   - OpenAPI / JSON Schema: `deprecated: true` on the operation, parameter or
     property.
   - HTTP: `Deprecation` header (RFC 9745) and `Sunset` header (RFC 8594) with the
     removal date; a `Link: <...>; rel="deprecation"` to the migration notes.
   - TypeScript: JSDoc `@deprecated Use X instead. Removed in v3.` on the type,
     field or function.
3. **Announce it.** A changelog entry under "Deprecated" naming the replacement
   and the removal version or date.
4. **Remove later.** Removal ships in a later release, after the window, and is
   listed under "Breaking" / "Removed".

#### Flag these
- **CRITICAL** — a public route, param, request field, response field or export
  is removed or renamed in the same PR that introduces its replacement, with no
  period in which the old form still works.
- **WARNING** — the old form still works but nothing marks it deprecated (no
  schema flag, header, JSDoc or changelog), or no removal date is given.
- **WARNING** — a removal of something deprecated earlier, but the PR gives no
  evidence that the window has passed.
- **SUGGESTION** — deprecation is marked in one place only (e.g. JSDoc but not
  the OpenAPI spec or response headers).

#### Good / Bad
```ts
// Bad: the old param and key vanish in one release
app.get('/v1/items/:id', async (req) => {
  const item = await store.get(req.params.id);   // was :itemId
  return { id: item.id, priceCents: item.cents }; // `price` gone
});

// Good: the old key stays, is marked, and has a removal date
app.get('/v1/items/:itemId', async (req, reply) => {
  const item = await store.get(req.params.itemId);
  reply.header('Deprecation', '@1798761600');     // since 2027-01-01
  reply.header('Sunset', 'Thu, 01 Jul 2027 00:00:00 GMT');
  return {
    id: item.id,
    price: item.cents / 100,   // deprecated: use priceCents, removed in v2
    priceCents: item.cents,
  };
});
```

#### What not to flag
Internal code no client can reach; APIs explicitly marked experimental or beta;
removals of items already deprecated with a passed sunset date that the PR cites.
