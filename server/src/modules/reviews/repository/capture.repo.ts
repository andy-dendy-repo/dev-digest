import { and, eq, sql } from 'drizzle-orm';
import type { DbOrTx } from '../../../db/client.js';
import * as t from '../../../db/schema.js';
import type { FindingSource, NewEvalCase, NewLearning, StoredCapture } from '../domain.js';
import { toFindingRecord } from './mappers.js';
import * as reviewRepo from './review.repo.js';

/** The finding with its run, PR and workspace; undefined when any link is missing. */
export async function findingSource(db: DbOrTx, findingId: string): Promise<FindingSource | undefined> {
  const ctx = await reviewRepo.findingContext(db, findingId);
  if (!ctx) return undefined;
  return {
    finding: toFindingRecord(ctx.finding),
    runId: ctx.review.runId,
    agentId: ctx.review.agentId,
    prId: ctx.pull.id,
    prNumber: ctx.pull.number,
    repoId: ctx.pull.repoId,
    workspaceId: ctx.pull.workspaceId,
  };
}

/** The learning created from a finding: its `sources` carry the finding id. */
export async function findLearning(
  db: DbOrTx,
  workspaceId: string,
  findingId: string,
): Promise<StoredCapture | undefined> {
  const [row] = await db
    .select({ id: t.memory.id })
    .from(t.memory)
    .where(
      and(
        eq(t.memory.workspaceId, workspaceId),
        eq(t.memory.kind, 'learning'),
        sql`${t.memory.sources} @> ${JSON.stringify([{ finding_id: findingId }])}::jsonb`,
      ),
    )
    .limit(1);
  return row;
}

export async function insertLearning(db: DbOrTx, values: NewLearning): Promise<StoredCapture> {
  const [row] = await db
    .insert(t.memory)
    .values({
      workspaceId: values.workspaceId,
      repoId: values.repoId,
      scope: 'repo',
      kind: 'learning',
      content: values.content,
      sources: values.sources,
    })
    .returning({ id: t.memory.id });
  return row!;
}

/** The eval case created from a finding: its `input_meta` carries the finding id. */
export async function findEvalCase(
  db: DbOrTx,
  workspaceId: string,
  findingId: string,
): Promise<StoredCapture | undefined> {
  const [row] = await db
    .select({ id: t.evalCases.id })
    .from(t.evalCases)
    .where(
      and(
        eq(t.evalCases.workspaceId, workspaceId),
        sql`${t.evalCases.inputMeta}->>'finding_id' = ${findingId}`,
      ),
    )
    .limit(1);
  return row;
}

export async function insertEvalCase(db: DbOrTx, values: NewEvalCase): Promise<StoredCapture> {
  const [row] = await db
    .insert(t.evalCases)
    .values({
      workspaceId: values.workspaceId,
      ownerKind: 'agent',
      ownerId: values.agentId,
      name: values.name,
      inputDiff: values.inputDiff,
      inputMeta: values.inputMeta,
      expectedOutput: values.expectedOutput,
    })
    .returning({ id: t.evalCases.id });
  return row!;
}
