# dev-digest-house-rules

House conventions for `dev-digest`. Flag changes that violate any rule below and cite the offending `file:line`.

## define-foreign-key-columns-as-uuid-column-name-n
Define foreign key columns as `uuid('column_name').notNull().references(() => otherTable.id, { onDelete: 'cascade' })`.

Detected in `server/src/db/schema/core.ts:22-27`:

```ts
workspaceId: uuid('workspace_id')
  .notNull()
  .references(() => workspaces.id, { onDelete: 'cascade' }),
userId: uuid('user_id')
  .notNull()
  .references(() => users.id, { onDelete: 'cascade' }),
```

## use-upper-snake-case-for-exported-constants-and
Use UPPER_SNAKE_CASE for exported constants and define them in dedicated constants files with JSDoc.

Detected in `server/src/modules/repo-intel/constants.ts:7-10`:

```ts
export const INDEX_JOB_KIND = 'repo-intel-index';
export const REFRESH_JOB_KIND = 'repo-intel-refresh';
/** Manual "re-analyze": fetch latest from origin + incremental reindex. */
export const RESYNC_JOB_KIND = 'repo-intel-resync';
```

## use-the-shared-now-helper-from-shared-ts
Use the shared `now()` helper from `_shared.ts` for `created_at` timestamp columns.

Detected in `server/src/db/schema/core.ts:8-11`:

```ts
  email: text('email').notNull(),
  name: text('name').notNull(),
  createdAt: now(),
});
```

## use-uuid-id-primarykey-defaultrandom-for-all-pri
Use `uuid('id').primaryKey().defaultRandom()` for all primary key columns in Drizzle table definitions.

Detected in `server/src/db/schema/core.ts:6-11`:

```ts
export const users = pgTable('users', {
  id: uuid('id').primaryKey().defaultRandom(),
  email: text('email').notNull(),
  name: text('name').notNull(),
  createdAt: now(),
});
```

## use-custom-apierror-class-for-all-fetch
Use custom `ApiError` class for all fetch failures, including network errors and non-JSON responses.

Detected in `client/src/lib/api.ts:8-19`:

```ts
export class ApiError extends Error {
  status: number;
  code?: string;
  details?: unknown;
  constructor(message: string, status: number, code?: string, details?: unknown) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}
```

## server-state-goes-through-react-query-hooks
Server state goes through React Query hooks in client/src/lib/hooks/<domain>.ts; mutations invalidate via the key factory.

Detected in `client/src/lib/hooks/agents.ts:8-13`:

```ts
export function useAgents() {
  return useQuery({
    queryKey: ["agents"],
    queryFn: () => api.get<Agent[]>("/agents"),
  });
}
```

## every-style-object-in-a-styles-ts-file
Every style object in a styles.ts file uses `satisfies CSSProperties`; the exported `s` map ends with `as const`.

Detected in `client/src/app/repos/[repoId]/pulls/[number]/_components/RunTraceDrawer/styles.ts:6-13`:

```ts
section: {
  border: "1px solid var(--border)",
  borderRadius: 8,
  overflow: "hidden",
  marginBottom: 14,
  background: "var(--bg-elevated)",
} satisfies CSSProperties,
sectionHead: {
```

When a change breaks a rule here, name the rule heading in the finding.