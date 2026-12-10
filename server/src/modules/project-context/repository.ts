import { asc, eq, inArray, sql } from 'drizzle-orm';
import type { DbOrTx } from '../../db/client.js';
import * as t from '../../db/schema.js';
import type { ContextAttachmentsPort } from './ports.js';

/**
 * Project Context data-access. Owns `agent_context_paths` and
 * `skill_context_paths`; reads `agents` and `agent_skills` for "used by".
 * Never writes the `agents` / `skills` rows, so attaching never bumps a version.
 */
export class ProjectContextRepository implements ContextAttachmentsPort {
  constructor(private db: DbOrTx) {}

  async getAgentPaths(agentId: string): Promise<string[]> {
    const rows = await this.db
      .select({ path: t.agentContextPaths.path })
      .from(t.agentContextPaths)
      .where(eq(t.agentContextPaths.agentId, agentId))
      .orderBy(asc(t.agentContextPaths.position));
    return rows.map((r) => r.path);
  }

  async setAgentPaths(agentId: string, paths: string[]): Promise<void> {
    await this.db.transaction(async (tx) => {
      await tx.delete(t.agentContextPaths).where(eq(t.agentContextPaths.agentId, agentId));
      if (paths.length > 0) {
        await tx
          .insert(t.agentContextPaths)
          .values(paths.map((path, position) => ({ agentId, path, position })));
      }
    });
  }

  async getSkillPaths(skillId: string): Promise<string[]> {
    const rows = await this.db
      .select({ path: t.skillContextPaths.path })
      .from(t.skillContextPaths)
      .where(eq(t.skillContextPaths.skillId, skillId))
      .orderBy(asc(t.skillContextPaths.position));
    return rows.map((r) => r.path);
  }

  async setSkillPaths(skillId: string, paths: string[]): Promise<void> {
    await this.db.transaction(async (tx) => {
      await tx.delete(t.skillContextPaths).where(eq(t.skillContextPaths.skillId, skillId));
      if (paths.length > 0) {
        await tx
          .insert(t.skillContextPaths)
          .values(paths.map((path, position) => ({ skillId, path, position })));
      }
    });
  }

  async skillPathsFor(skillIds: string[]): Promise<Map<string, string[]>> {
    const out = new Map<string, string[]>(skillIds.map((id) => [id, []]));
    if (skillIds.length === 0) return out;
    const rows = await this.db
      .select({ skillId: t.skillContextPaths.skillId, path: t.skillContextPaths.path })
      .from(t.skillContextPaths)
      .where(inArray(t.skillContextPaths.skillId, skillIds))
      .orderBy(asc(t.skillContextPaths.skillId), asc(t.skillContextPaths.position));
    for (const r of rows) out.get(r.skillId)?.push(r.path);
    return out;
  }

  async usedByAgents(workspaceId: string, paths: string[]): Promise<Map<string, number>> {
    const out = new Map<string, number>(paths.map((p) => [p, 0]));
    if (paths.length === 0) return out;
    const rows = await this.db.execute<{ path: string; agents: number }>(sql`
      SELECT u.path AS path, COUNT(DISTINCT u.agent_id)::int AS agents
      FROM (
        SELECT acp.path AS path, acp.agent_id AS agent_id
        FROM ${t.agentContextPaths} acp
        JOIN ${t.agents} a ON a.id = acp.agent_id
        WHERE a.workspace_id = ${workspaceId}
        UNION ALL
        SELECT scp.path AS path, ags.agent_id AS agent_id
        FROM ${t.skillContextPaths} scp
        JOIN ${t.agentSkills} ags ON ags.skill_id = scp.skill_id
        JOIN ${t.agents} a ON a.id = ags.agent_id
        WHERE a.workspace_id = ${workspaceId}
      ) u
      WHERE u.path IN (${sql.join(
        paths.map((p) => sql`${p}`),
        sql`, `,
      )})
      GROUP BY u.path
    `);
    for (const r of rows) out.set(r.path, r.agents);
    return out;
  }
}
