import { sql } from 'drizzle-orm';
import {
  pgTable,
  uuid,
  text,
  integer,
  bigint,
  timestamp,
  doublePrecision,
  index,
  uniqueIndex,
  check,
} from 'drizzle-orm/pg-core';
import { workspaces } from './core';
import { agents } from './agents';
import { agentRuns } from './runs';

export const ciInstallations = pgTable(
  'ci_installations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    agentId: uuid('agent_id')
      .notNull()
      .references(() => agents.id, { onDelete: 'cascade' }),
    repo: text('repo').notNull(),
    /** Numeric GitHub repository id: stable across renames, checked on ingest. */
    repoGithubId: bigint('repo_github_id', { mode: 'number' }).notNull(),
    targetType: text('target_type', { enum: ['gha', 'circle', 'jenkins', 'cli'] }).notNull(),
    /** Slug used in `.devdigest/agents/<slug>.yaml`; kept after a rename. */
    agentSlug: text('agent_slug').notNull(),
    postAs: text('post_as', { enum: ['github_review', 'pr_comment', 'none'] })
      .notNull()
      .default('github_review'),
    triggers: text('triggers')
      .array()
      .notNull()
      .default(sql`'{opened,synchronize}'::text[]`),
    workflowVersion: integer('workflow_version').notNull().default(1),
    prUrl: text('pr_url'),
    lastIngestedAt: timestamp('last_ingested_at', { withTimezone: true }),
    installedAt: timestamp('installed_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => ({
    agentRepoUq: uniqueIndex('ci_installations_agent_repo_uq').on(t.agentId, t.repoGithubId),
    repoIdx: index('ci_installations_repo_github_id_idx').on(t.repoGithubId),
  }),
);

export const ciRuns = pgTable(
  'ci_runs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    ciInstallationId: uuid('ci_installation_id').references(() => ciInstallations.id, {
      onDelete: 'set null',
    }),
    agentId: uuid('agent_id').references(() => agents.id, { onDelete: 'set null' }),
    agentRunId: uuid('agent_run_id').references(() => agentRuns.id, { onDelete: 'set null' }),
    repo: text('repo').notNull(),
    prNumber: integer('pr_number'),
    headSha: text('head_sha'),
    /** GitHub workflow run id; the dedupe key for ingest. */
    githubRunId: bigint('github_run_id', { mode: 'number' }).notNull().unique(),
    ranAt: timestamp('ran_at', { withTimezone: true }),
    status: text('status'),
    verdict: text('verdict', { enum: ['passed', 'changes_requested', 'failed'] }).notNull(),
    findingsCount: integer('findings_count'),
    critical: integer('critical'),
    warning: integer('warning'),
    suggestion: integer('suggestion'),
    costUsd: doublePrecision('cost_usd'),
    durationMs: integer('duration_ms'),
    githubUrl: text('github_url'),
    prUrl: text('pr_url'),
    source: text('source'),
  },
  (t) => ({
    verdictCheck: check(
      'ci_runs_verdict_check',
      sql`${t.verdict} IN ('passed','changes_requested','failed')`,
    ),
    workspaceRanIdx: index('ci_runs_workspace_ran_at_idx').on(t.workspaceId, t.ranAt),
    agentRanIdx: index('ci_runs_agent_ran_at_idx').on(t.agentId, t.ranAt),
    installationIdx: index('ci_runs_ci_installation_id_idx').on(t.ciInstallationId),
    agentRunIdx: index('ci_runs_agent_run_id_idx').on(t.agentRunId),
  }),
);
