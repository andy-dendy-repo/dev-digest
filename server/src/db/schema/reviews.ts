import { sql } from 'drizzle-orm';
import { pgTable, uuid, text, integer, jsonb, timestamp, doublePrecision, index, check } from 'drizzle-orm/pg-core';
import type { IntentSource, MissingContext } from '@devdigest/shared';
import { now } from './_shared';
import { workspaces } from './core';
import { pullRequests } from './pulls';

// ============================================================ Review & findings

export const reviews = pgTable(
  'reviews',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    prId: uuid('pr_id')
      .notNull()
      .references(() => pullRequests.id, { onDelete: 'cascade' }),
    agentId: uuid('agent_id'),
    /** The agent_run that produced this review (links the timeline run ↔ review). */
    runId: uuid('run_id'),
    kind: text('kind', { enum: ['summary', 'review'] }).notNull(),
    verdict: text('verdict'),
    summary: text('summary'),
    score: integer('score'),
    model: text('model'),
    createdAt: now(),
  },
  (t) => ({
    // PR list "latest review per PR" (pr_id IN … AND kind='review' ORDER BY created_at DESC)
    // and the PR's review list (pr_id ORDER BY created_at DESC).
    prKindCreatedIdx: index('reviews_pr_kind_created_idx').on(t.prId, t.kind, t.createdAt),
    // deleteAgentRun removes the review a run produced (no FK to agent_runs).
    runIdx: index('reviews_run_idx').on(t.runId),
  }),
);

export const findings = pgTable(
  'findings',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    reviewId: uuid('review_id')
      .notNull()
      .references(() => reviews.id, { onDelete: 'cascade' }),
    file: text('file').notNull(),
    startLine: integer('start_line').notNull(),
    endLine: integer('end_line').notNull(),
    severity: text('severity').notNull(),
    category: text('category').notNull(),
    title: text('title').notNull(),
    rationale: text('rationale').notNull(),
    suggestion: text('suggestion'),
    confidence: doublePrecision('confidence').notNull(),
    kind: text('kind').notNull().default('finding'),
    trifectaComponents: jsonb('trifecta_components').$type<string[]>(),
    // M3: 'in' | 'out' of the PR's derived intent; null when no intent was used.
    scope: text('scope', { enum: ['in', 'out'] }),
    acceptedAt: timestamp('accepted_at', { withTimezone: true }),
    dismissedAt: timestamp('dismissed_at', { withTimezone: true }),
  },
  (t) => ({
    // FK lookup: findings of a review (PR list briefs, review detail, cascade delete).
    reviewIdx: index('findings_review_idx').on(t.reviewId),
    scopeCheck: check('findings_scope_check', sql`${t.scope} IN ('in', 'out')`),
  }),
);

export const prIntent = pgTable(
  'pr_intent',
  {
    prId: uuid('pr_id')
      .primaryKey()
      .references(() => pullRequests.id, { onDelete: 'cascade' }),
    // Nullable: a 'failed' row has no derived intent (see the row CHECKs below).
    intent: text('intent'),
    inScope: jsonb('in_scope').$type<string[]>().notNull().default(sql`'[]'::jsonb`),
    outOfScope: jsonb('out_of_scope').$type<string[]>().notNull().default(sql`'[]'::jsonb`),
    // M3 provenance. status 'ready' rows carry a derived intent; 'failed' rows keep a short safe error.
    confidence: text('confidence', { enum: ['high', 'medium', 'low'] }),
    sources: jsonb('sources').$type<IntentSource[]>().notNull().default(sql`'[]'::jsonb`),
    missingContext: jsonb('missing_context').$type<MissingContext[]>().notNull().default(sql`'[]'::jsonb`),
    notes: text('notes'),
    headSha: text('head_sha').notNull(),
    provider: text('provider'),
    model: text('model'),
    tokensIn: integer('tokens_in'),
    tokensOut: integer('tokens_out'),
    costUsd: doublePrecision('cost_usd'),
    status: text('status', { enum: ['ready', 'failed'] }).notNull().default('ready'),
    error: text('error'),
    derivedAt: timestamp('derived_at', { withTimezone: true }).notNull().default(sql`now()`),
  },
  (t) => ({
    confidenceCheck: check('pr_intent_confidence_check', sql`${t.confidence} IN ('high', 'medium', 'low')`),
    statusCheck: check('pr_intent_status_check', sql`${t.status} IN ('ready', 'failed')`),
    // A ready row must carry the derived intent and its confidence; a failed row must say why.
    readyCheck: check('pr_intent_ready_check', sql`${t.status} = 'failed' OR (${t.intent} IS NOT NULL AND ${t.confidence} IS NOT NULL)`),
    failedCheck: check('pr_intent_failed_check', sql`${t.status} = 'ready' OR ${t.error} IS NOT NULL`),
    sourcesCheck: check('pr_intent_sources_check', sql`jsonb_typeof(${t.sources}) = 'array'`),
    missingCheck: check('pr_intent_missing_context_check', sql`jsonb_typeof(${t.missingContext}) = 'array'`),
  }),
);

export const prBrief = pgTable('pr_brief', {
  prId: uuid('pr_id')
    .primaryKey()
    .references(() => pullRequests.id, { onDelete: 'cascade' }),
  json: jsonb('json').notNull(),
});
