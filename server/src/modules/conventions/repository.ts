import { and, asc, desc, eq, inArray, ne, sql } from 'drizzle-orm';
import type { ConventionStatus } from '@devdigest/shared';
import type { DbOrTx } from '../../db/client.js';
import * as t from '../../db/schema.js';
import { normalizeRule } from './helpers.js';
import type { ConventionPatch, ConventionRecord, ConventionsPort, NewConvention } from './ports.js';

type Row = typeof t.conventions.$inferSelect;

const toRecord = (r: Row): ConventionRecord => ({
  id: r.id,
  workspaceId: r.workspaceId,
  repoId: r.repoId,
  rule: r.rule,
  evidencePath: r.evidencePath,
  evidenceSnippet: r.evidenceSnippet,
  evidenceStartLine: r.evidenceStartLine,
  evidenceEndLine: r.evidenceEndLine,
  confidence: r.confidence,
  status: r.status,
  createdAt: r.createdAt,
});

/** Same file and lines = the same convention, whatever its (edited) wording. */
const evidenceKey = (c: Pick<Row, 'evidencePath' | 'evidenceStartLine' | 'evidenceEndLine'>) =>
  `@${c.evidencePath}:${c.evidenceStartLine}-${c.evidenceEndLine}`;

/** M2 — conventions data-access. Owns `conventions`; workspace-scoped throughout. */
export class ConventionsRepository implements ConventionsPort {
  /** `db` is the shared client or a unit-of-work transaction (see db/unit-of-work.ts). */
  constructor(private db: DbOrTx) {}

  async listByRepo(workspaceId: string, repoId: string): Promise<ConventionRecord[]> {
    const rows = await this.db
      .select()
      .from(t.conventions)
      .where(and(eq(t.conventions.workspaceId, workspaceId), eq(t.conventions.repoId, repoId)))
      .orderBy(desc(t.conventions.confidence), asc(t.conventions.createdAt), asc(t.conventions.id));
    return rows.map(toRecord);
  }

  async replacePending(workspaceId: string, repoId: string, rows: NewConvention[]): Promise<number> {
    return this.db.transaction(async (tx) => {
      // One re-scan per repo at a time: a concurrent one waits, then sees these rows as decided/pending.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`conventions:${repoId}`}))`);
      const scope = and(eq(t.conventions.workspaceId, workspaceId), eq(t.conventions.repoId, repoId));
      await tx.delete(t.conventions).where(and(scope, eq(t.conventions.status, 'pending')));
      const decided = await tx
        .select()
        .from(t.conventions)
        .where(and(scope, ne(t.conventions.status, 'pending')));
      // A decided rule may have been edited, so its evidence identifies it too.
      const known = new Set(decided.flatMap((d) => [normalizeRule(d.rule), evidenceKey(d)]));
      const fresh = rows.filter((r) => !known.has(normalizeRule(r.rule)) && !known.has(evidenceKey(r)));
      if (fresh.length === 0) return 0;
      await tx.insert(t.conventions).values(fresh.map((r) => ({ ...r, workspaceId, repoId, status: 'pending' as const })));
      return fresh.length;
    });
  }

  async update(workspaceId: string, id: string, patch: ConventionPatch): Promise<ConventionRecord | undefined> {
    const [row] = await this.db
      .update(t.conventions)
      .set({
        ...(patch.rule !== undefined ? { rule: patch.rule } : {}),
        ...(patch.status !== undefined ? { status: patch.status } : {}),
      })
      .where(and(eq(t.conventions.workspaceId, workspaceId), eq(t.conventions.id, id)))
      .returning();
    return row && toRecord(row);
  }

  async setStatus(workspaceId: string, repoId: string, ids: string[], status: ConventionStatus): Promise<number> {
    if (ids.length === 0) return 0;
    const rows = await this.db
      .update(t.conventions)
      .set({ status })
      .where(
        and(
          eq(t.conventions.workspaceId, workspaceId),
          eq(t.conventions.repoId, repoId),
          inArray(t.conventions.id, ids),
        ),
      )
      .returning({ id: t.conventions.id });
    return rows.length;
  }
}
