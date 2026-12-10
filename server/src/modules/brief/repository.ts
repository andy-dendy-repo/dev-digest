import { eq } from 'drizzle-orm';
import type { PrBriefRecord } from '@devdigest/shared';
import type { DbOrTx } from '../../db/client.js';
import * as t from '../../db/schema.js';
import type { BriefStore } from './ports.js';

/** Drizzle implementation of `BriefStore` over `pr_brief` (one JSON document per PR). */
export class BriefRepository implements BriefStore {
  constructor(private db: DbOrTx) {}

  async get(prId: string): Promise<unknown | null> {
    const [row] = await this.db.select({ json: t.prBrief.json }).from(t.prBrief).where(eq(t.prBrief.prId, prId));
    return row ? row.json : null;
  }

  async save(prId: string, record: PrBriefRecord): Promise<void> {
    await this.db
      .insert(t.prBrief)
      .values({ prId, json: record })
      .onConflictDoUpdate({ target: t.prBrief.prId, set: { json: record } });
  }
}
