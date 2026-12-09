import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { eq } from 'drizzle-orm';
import { startPg, dockerAvailable, type PgFixture } from './helpers/pg.js';
import { seed } from '../src/db/seed.js';
import * as t from '../src/db/schema.js';
import { ProjectContextRepository } from '../src/modules/project-context/repository.js';

const hasDocker = await dockerAvailable();
const d = hasDocker ? describe : describe.skip;

/**
 * SPEC-01 T4 over real Postgres: ordered, replace-style attachments that never
 * touch the agents/skills rows (AC-36), and the workspace-scoped "used by" count (AC-11).
 */
d('project-context repository', () => {
  let pg: PgFixture;
  let repo: ProjectContextRepository;
  let workspaceId: string;
  let seq = 0;

  beforeAll(async () => {
    pg = await startPg();
    await seed(pg.handle.db);
    repo = new ProjectContextRepository(pg.handle.db);
    const [ws] = await pg.handle.db.select().from(t.workspaces).limit(1);
    workspaceId = ws!.id;
  });
  afterAll(async () => {
    await pg?.stop();
  });

  async function makeAgent(ws = workspaceId) {
    const [row] = await pg.handle.db
      .insert(t.agents)
      .values({ workspaceId: ws, name: `ctx-agent-${seq++}`, provider: 'openai', model: 'm', systemPrompt: 'p' })
      .returning();
    return row!;
  }
  async function makeSkill(ws = workspaceId) {
    const [row] = await pg.handle.db
      .insert(t.skills)
      .values({
        workspaceId: ws,
        name: `ctx-skill-${seq++}`,
        description: 'd',
        type: 'rubric',
        source: 'manual',
        body: 'b',
      })
      .returning();
    return row!;
  }

  it('set then get keeps order; replace drops removed', async () => {
    const agent = await makeAgent();
    await repo.setAgentPaths(agent.id, ['specs/b.md', 'docs/a.md', 'insights/c.md']);
    expect(await repo.getAgentPaths(agent.id)).toEqual(['specs/b.md', 'docs/a.md', 'insights/c.md']);
    await repo.setAgentPaths(agent.id, ['docs/a.md', 'specs/new.md']);
    expect(await repo.getAgentPaths(agent.id)).toEqual(['docs/a.md', 'specs/new.md']);
    await repo.setAgentPaths(agent.id, []);
    expect(await repo.getAgentPaths(agent.id)).toEqual([]);

    const skill = await makeSkill();
    await repo.setSkillPaths(skill.id, ['docs/z.md', 'docs/y.md']);
    expect(await repo.getSkillPaths(skill.id)).toEqual(['docs/z.md', 'docs/y.md']);
    const empty = await makeSkill();
    const map = await repo.skillPathsFor([skill.id, empty.id]);
    expect(map.get(skill.id)).toEqual(['docs/z.md', 'docs/y.md']);
    expect(map.get(empty.id)).toEqual([]);
  });

  it('agents.version and skills.version are unchanged after sets (AC-36)', async () => {
    const agent = await makeAgent();
    const skill = await makeSkill();
    await repo.setAgentPaths(agent.id, ['docs/a.md']);
    await repo.setSkillPaths(skill.id, ['docs/a.md']);
    const [a] = await pg.handle.db.select().from(t.agents).where(eq(t.agents.id, agent.id));
    const [s] = await pg.handle.db.select().from(t.skills).where(eq(t.skills.id, skill.id));
    expect(a!.version).toBe(agent.version);
    expect(s!.version).toBe(skill.version);
    const versions = await pg.handle.db.select().from(t.agentVersions).where(eq(t.agentVersions.agentId, agent.id));
    expect(versions).toHaveLength(0);
  });

  it('usedByAgents counts direct + via a disabled skill/link once per agent; other workspace excluded (AC-11)', async () => {
    const [other] = await pg.handle.db.insert(t.workspaces).values({ name: 'Other ctx' }).returning();
    const a1 = await makeAgent();
    const a2 = await makeAgent();
    const foreignAgent = await makeAgent(other!.id);
    const skill = await makeSkill();
    const disabledSkill = await pg.handle.db
      .insert(t.skills)
      .values({
        workspaceId,
        name: `ctx-skill-off-${seq++}`,
        description: 'd',
        type: 'rubric',
        source: 'manual',
        body: 'b',
        enabled: false,
      })
      .returning()
      .then((r) => r[0]!);

    await repo.setAgentPaths(a1.id, ['docs/shared.md', 'docs/only-a1.md']);
    await repo.setSkillPaths(skill.id, ['docs/shared.md']);
    await repo.setSkillPaths(disabledSkill.id, ['docs/via-off.md']);
    await pg.handle.db.insert(t.agentSkills).values([
      { agentId: a1.id, skillId: skill.id }, // a1 also reaches shared.md via the skill: still counted once
      { agentId: a2.id, skillId: skill.id, enabled: false }, // disabled link still counts
      { agentId: a2.id, skillId: disabledSkill.id },
    ]);
    await repo.setAgentPaths(foreignAgent.id, ['docs/shared.md']);

    const counts = await repo.usedByAgents(workspaceId, ['docs/shared.md', 'docs/only-a1.md', 'docs/via-off.md', 'docs/none.md']);
    expect(counts.get('docs/shared.md')).toBe(2);
    expect(counts.get('docs/only-a1.md')).toBe(1);
    expect(counts.get('docs/via-off.md')).toBe(1);
    expect(counts.get('docs/none.md')).toBe(0);
    expect(await repo.usedByAgents(workspaceId, [])).toEqual(new Map());
  });

  it('deleting an agent or a skill cascades its paths', async () => {
    const agent = await makeAgent();
    const skill = await makeSkill();
    await repo.setAgentPaths(agent.id, ['docs/a.md']);
    await repo.setSkillPaths(skill.id, ['docs/a.md']);
    await pg.handle.db.delete(t.agents).where(eq(t.agents.id, agent.id));
    await pg.handle.db.delete(t.skills).where(eq(t.skills.id, skill.id));
    expect(await pg.handle.db.select().from(t.agentContextPaths).where(eq(t.agentContextPaths.agentId, agent.id))).toEqual([]);
    expect(await pg.handle.db.select().from(t.skillContextPaths).where(eq(t.skillContextPaths.skillId, skill.id))).toEqual([]);
  });
});
