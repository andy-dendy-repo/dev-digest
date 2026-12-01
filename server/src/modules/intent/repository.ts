import { and, asc, eq, sql } from 'drizzle-orm';
import type { PrIntentRecord } from '@devdigest/shared';
import type { DbOrTx } from '../../db/client.js';
import * as t from '../../db/schema.js';
import type { IntentPullContext, IntentStore, StoredIntent } from './ports.js';

/** Drizzle implementation of `IntentStore` over `pull_requests` / `pr_files` / `pr_intent`. */
export class IntentRepository implements IntentStore {
  constructor(private db: DbOrTx) {}

  async getPullContext(workspaceId: string, prId: string): Promise<IntentPullContext | undefined> {
    const [row] = await this.db
      .select({ pull: t.pullRequests, owner: t.repos.owner, name: t.repos.name })
      .from(t.pullRequests)
      .innerJoin(t.repos, eq(t.repos.id, t.pullRequests.repoId))
      .where(and(eq(t.pullRequests.id, prId), eq(t.pullRequests.workspaceId, workspaceId)));
    if (!row) return undefined;
    const files = await this.db
      .select({
        path: t.prFiles.path,
        additions: t.prFiles.additions,
        deletions: t.prFiles.deletions,
        patch: t.prFiles.patch,
      })
      .from(t.prFiles)
      .where(eq(t.prFiles.prId, prId))
      .orderBy(asc(t.prFiles.path));
    return {
      id: row.pull.id,
      number: row.pull.number,
      title: row.pull.title,
      body: row.pull.body,
      headSha: row.pull.headSha,
      linkedRefs: row.pull.linkedRefs,
      repo: { owner: row.owner, name: row.name },
      files,
    };
  }

  async get(prId: string): Promise<StoredIntent | undefined> {
    const [row] = await this.db.select().from(t.prIntent).where(eq(t.prIntent.prId, prId));
    if (!row) return undefined;
    if (row.status === 'failed' || row.intent === null || row.confidence === null) {
      return {
        status: 'failed',
        prId,
        headSha: row.headSha,
        error: row.error ?? 'Intent derivation failed',
        provider: row.provider,
        model: row.model,
        derivedAt: row.derivedAt.toISOString(),
      };
    }
    return {
      status: 'ready',
      record: {
        pr_id: prId,
        intent: row.intent,
        in_scope: row.inScope,
        out_of_scope: row.outOfScope,
        confidence: row.confidence,
        sources: row.sources,
        missing_context: row.missingContext,
        notes: row.notes,
        head_sha: row.headSha,
        provider: row.provider ?? '',
        model: row.model ?? '',
        tokens_in: row.tokensIn ?? 0,
        tokens_out: row.tokensOut ?? 0,
        cost_usd: row.costUsd,
        derived_at: row.derivedAt.toISOString(),
      },
    };
  }

  async saveReady(record: PrIntentRecord): Promise<void> {
    const values = {
      prId: record.pr_id,
      intent: record.intent,
      inScope: record.in_scope,
      outOfScope: record.out_of_scope,
      confidence: record.confidence,
      sources: record.sources,
      missingContext: record.missing_context,
      notes: record.notes ?? null,
      headSha: record.head_sha,
      provider: record.provider,
      model: record.model,
      tokensIn: record.tokens_in,
      tokensOut: record.tokens_out,
      costUsd: record.cost_usd,
      status: 'ready' as const,
      error: null,
      derivedAt: new Date(record.derived_at),
    };
    const { prId: _pk, ...set } = values;
    await this.db.insert(t.prIntent).values(values).onConflictDoUpdate({ target: t.prIntent.prId, set });
  }

  async saveFailed(row: {
    prId: string;
    headSha: string;
    provider: string;
    model: string;
    error: string;
  }): Promise<void> {
    const values = {
      prId: row.prId,
      intent: null,
      inScope: [],
      outOfScope: [],
      confidence: null,
      sources: [],
      missingContext: [],
      notes: null,
      headSha: row.headSha,
      provider: row.provider,
      model: row.model,
      tokensIn: null,
      tokensOut: null,
      costUsd: null,
      status: 'failed' as const,
      error: row.error,
      derivedAt: sql`now()`,
    };
    const { prId: _pk, ...set } = values;
    await this.db.insert(t.prIntent).values(values).onConflictDoUpdate({ target: t.prIntent.prId, set });
  }
}
