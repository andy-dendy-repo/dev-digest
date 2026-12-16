import { pgTable, uuid, text, integer, primaryKey, check } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { agents } from './agents';
import { skills } from './skills';

/**
 * Project Context attachments: the ordered, repo-relative document paths an
 * agent or a skill carries into a review. Separate from the `agents` / `skills`
 * rows on purpose — attaching a document never bumps a version.
 */
export const agentContextPaths = pgTable(
  'agent_context_paths',
  {
    agentId: uuid('agent_id')
      .notNull()
      .references(() => agents.id, { onDelete: 'cascade' }),
    path: text('path').notNull(),
    position: integer('position').notNull(),
  },
  (t) => ({
    pk: primaryKey({ columns: [t.agentId, t.path] }),
    positionNonNegative: check('agent_context_paths_position_check', sql`${t.position} >= 0`),
  }),
);

export const skillContextPaths = pgTable(
  'skill_context_paths',
  {
    skillId: uuid('skill_id')
      .notNull()
      .references(() => skills.id, { onDelete: 'cascade' }),
    path: text('path').notNull(),
    position: integer('position').notNull(),
  },
  (t) => ({
    pk: primaryKey({ columns: [t.skillId, t.path] }),
    positionNonNegative: check('skill_context_paths_position_check', sql`${t.position} >= 0`),
  }),
);
