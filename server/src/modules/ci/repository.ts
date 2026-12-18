import { and, asc, desc, eq, inArray, ne, sql } from 'drizzle-orm';
import type { AgentCiOverview, CiInstallation, CiRun, CiTrigger } from '@devdigest/shared';
import type { DbOrTx } from '../../db/client.js';
import * as t from '../../db/schema.js';
import { OVERVIEW_RUNS, type CiLearning } from './domain.js';
import type {
  CiAgentRunInsert,
  CiRunInsert,
  CiStore,
  InstallationWithAgent,
  UpsertInstallationInput,
} from './ports.js';

const TRIGGERS: ReadonlySet<string> = new Set<CiTrigger>(['opened', 'synchronize', 'reopened']);

type InstallationRow = typeof t.ciInstallations.$inferSelect;
type RunRow = typeof t.ciRuns.$inferSelect;
type LastRun = NonNullable<CiInstallation['last_run']>;

const iso = (d: Date | null): string | null => (d ? d.toISOString() : null);

function toInstallation(row: InstallationRow, lastRun: LastRun | null = null): CiInstallation {
  return {
    id: row.id,
    agent_id: row.agentId,
    repo: row.repo,
    target_type: row.targetType,
    installed_at: row.installedAt.toISOString(),
    repo_github_id: row.repoGithubId,
    post_as: row.postAs,
    triggers: row.triggers.filter((x): x is CiTrigger => TRIGGERS.has(x)),
    agent_slug: row.agentSlug,
    workflow_version: row.workflowVersion,
    pr_url: row.prUrl,
    last_ingested_at: iso(row.lastIngestedAt),
    last_run: lastRun,
  };
}

function toRun(row: RunRow, agentName: string | null): CiRun {
  return {
    id: row.id,
    ci_installation_id: row.ciInstallationId,
    pr_number: row.prNumber,
    ran_at: iso(row.ranAt),
    status: row.status,
    findings_count: row.findingsCount,
    cost_usd: row.costUsd,
    github_url: row.githubUrl,
    source: row.source,
    agent: agentName,
    duration_s: row.durationMs === null ? null : row.durationMs / 1000,
    agent_id: row.agentId,
    repo: row.repo,
    head_sha: row.headSha,
    github_run_id: row.githubRunId,
    duration_ms: row.durationMs,
    verdict: row.verdict,
    critical: row.critical,
    warning: row.warning,
    suggestion: row.suggestion,
    pr_url: row.prUrl,
    agent_run_id: row.agentRunId,
  };
}

function runStatus(run: CiRunInsert): string {
  if (run.verdict === 'failed') return 'failed';
  return run.findings_count === 0 ? 'no_findings' : 'succeeded';
}

/** Drizzle implementation of `CiStore` over `ci_installations`, `ci_runs`, `agent_runs` and `memory`. */
export class CiRepository implements CiStore {
  constructor(private db: DbOrTx) {}

  async findInstallation(agentId: string, repoGithubId: number): Promise<CiInstallation | null> {
    const [row] = await this.db
      .select()
      .from(t.ciInstallations)
      .where(and(eq(t.ciInstallations.agentId, agentId), eq(t.ciInstallations.repoGithubId, repoGithubId)));
    return row ? toInstallation(row) : null;
  }

  async installationOfOtherAgent(
    workspaceId: string,
    repoGithubId: number,
    agentId: string,
  ): Promise<{ agentName: string } | null> {
    const [row] = await this.db
      .select({ agentName: t.agents.name })
      .from(t.ciInstallations)
      .innerJoin(t.agents, eq(t.agents.id, t.ciInstallations.agentId))
      .where(
        and(
          eq(t.agents.workspaceId, workspaceId),
          eq(t.ciInstallations.repoGithubId, repoGithubId),
          ne(t.ciInstallations.agentId, agentId),
        ),
      )
      .limit(1);
    return row ?? null;
  }

  async upsertInstallation(input: UpsertInstallationInput): Promise<CiInstallation> {
    const [row] = await this.db
      .insert(t.ciInstallations)
      .values({
        agentId: input.agentId,
        repo: input.repo,
        repoGithubId: input.repoGithubId,
        targetType: input.targetType,
        agentSlug: input.agentSlug,
        postAs: input.postAs,
        triggers: input.triggers,
        workflowVersion: input.workflowVersion,
        prUrl: input.prUrl,
      })
      .onConflictDoUpdate({
        target: [t.ciInstallations.agentId, t.ciInstallations.repoGithubId],
        // `agentSlug` is deliberately absent: it is fixed by the first install.
        set: {
          repo: input.repo,
          targetType: input.targetType,
          postAs: input.postAs,
          triggers: input.triggers,
          workflowVersion: input.workflowVersion,
          prUrl: input.prUrl,
        },
      })
      .returning();
    return toInstallation(row!);
  }

  async listInstallations(workspaceId: string, agentId?: string): Promise<InstallationWithAgent[]> {
    const rows = await this.db
      .select({ inst: t.ciInstallations, agentName: t.agents.name })
      .from(t.ciInstallations)
      .innerJoin(t.agents, eq(t.agents.id, t.ciInstallations.agentId))
      .where(
        and(
          eq(t.agents.workspaceId, workspaceId),
          agentId ? eq(t.ciInstallations.agentId, agentId) : undefined,
        ),
      )
      .orderBy(asc(t.ciInstallations.installedAt), asc(t.ciInstallations.id));
    return rows.map((r) => ({ installation: toInstallation(r.inst), agentName: r.agentName }));
  }

  async overview(workspaceId: string, agentId: string): Promise<AgentCiOverview> {
    const rows = await this.db
      .select()
      .from(t.ciInstallations)
      .where(eq(t.ciInstallations.agentId, agentId))
      .orderBy(asc(t.ciInstallations.installedAt), asc(t.ciInstallations.id));

    const lastRuns = new Map<string, LastRun>();
    if (rows.length > 0) {
      const latest = await this.db
        .selectDistinctOn([t.ciRuns.ciInstallationId], {
          installationId: t.ciRuns.ciInstallationId,
          verdict: t.ciRuns.verdict,
          ranAt: t.ciRuns.ranAt,
        })
        .from(t.ciRuns)
        .where(
          inArray(
            t.ciRuns.ciInstallationId,
            rows.map((r) => r.id),
          ),
        )
        .orderBy(t.ciRuns.ciInstallationId, sql`${t.ciRuns.ranAt} desc nulls last`);
      for (const l of latest) {
        if (l.installationId) lastRuns.set(l.installationId, { verdict: l.verdict, ran_at: iso(l.ranAt) });
      }
    }

    const runRows = await this.db
      .select({ run: t.ciRuns, agentName: t.agents.name })
      .from(t.ciRuns)
      .leftJoin(t.agents, eq(t.agents.id, t.ciRuns.agentId))
      .where(and(eq(t.ciRuns.workspaceId, workspaceId), eq(t.ciRuns.agentId, agentId)))
      .orderBy(sql`${t.ciRuns.ranAt} desc nulls last`, desc(t.ciRuns.id))
      .limit(OVERVIEW_RUNS);

    return {
      installations: rows.map((r) => toInstallation(r, lastRuns.get(r.id) ?? null)),
      runs: runRows.map((r) => toRun(r.run, r.agentName)),
      active_repos: rows.length,
    };
  }

  async listRuns(workspaceId: string, limit: number): Promise<CiRun[]> {
    const rows = await this.db
      .select({ run: t.ciRuns, agentName: t.agents.name })
      .from(t.ciRuns)
      .leftJoin(t.agents, eq(t.agents.id, t.ciRuns.agentId))
      .where(eq(t.ciRuns.workspaceId, workspaceId))
      .orderBy(sql`${t.ciRuns.ranAt} desc nulls last`, desc(t.ciRuns.id))
      .limit(limit);
    return rows.map((r) => toRun(r.run, r.agentName));
  }

  async knownRunIds(ids: number[]): Promise<Set<number>> {
    if (ids.length === 0) return new Set();
    const rows = await this.db
      .select({ id: t.ciRuns.githubRunId })
      .from(t.ciRuns)
      .where(inArray(t.ciRuns.githubRunId, ids));
    return new Set(rows.map((r) => r.id));
  }

  async recordRun(run: CiRunInsert, agentRun: CiAgentRunInsert): Promise<'inserted' | 'known'> {
    return this.db.transaction(async (tx) => {
      const [ci] = await tx
        .insert(t.ciRuns)
        .values({
          workspaceId: run.workspaceId,
          ciInstallationId: run.ciInstallationId,
          agentId: run.agentId,
          repo: run.repo,
          prNumber: run.pr_number,
          headSha: run.head_sha,
          githubRunId: run.github_run_id,
          ranAt: run.ran_at ? new Date(run.ran_at) : null,
          status: runStatus(run),
          verdict: run.verdict,
          findingsCount: run.findings_count,
          critical: run.critical,
          warning: run.warning,
          suggestion: run.suggestion,
          costUsd: run.cost_usd,
          durationMs: run.duration_ms,
          githubUrl: run.github_url,
          prUrl: run.prUrl,
          source: 'ci',
        })
        .onConflictDoNothing({ target: t.ciRuns.githubRunId })
        .returning({ id: t.ciRuns.id });
      if (!ci) return 'known';

      const [ar] = await tx
        .insert(t.agentRuns)
        .values({
          workspaceId: agentRun.workspaceId,
          agentId: agentRun.agentId,
          prId: agentRun.prId,
          ...(agentRun.ranAt ? { ranAt: new Date(agentRun.ranAt) } : {}),
          provider: 'openrouter',
          model: null,
          durationMs: agentRun.durationMs,
          costUsd: agentRun.costUsd,
          status: agentRun.status,
          error: agentRun.error,
          source: 'ci',
          findingsCount: agentRun.findingsCount,
        })
        .returning({ id: t.agentRuns.id });
      await tx.update(t.ciRuns).set({ agentRunId: ar!.id }).where(eq(t.ciRuns.id, ci.id));
      return 'inserted';
    });
  }

  async setLastIngested(installationId: string, at: Date): Promise<void> {
    await this.db
      .update(t.ciInstallations)
      .set({ lastIngestedAt: at })
      .where(eq(t.ciInstallations.id, installationId));
  }

  async repoLearnings(workspaceId: string, repoId: string): Promise<CiLearning[]> {
    const rows = await this.db
      .select({
        content: t.memory.content,
        confidence: t.memory.confidence,
        createdAt: t.memory.createdAt,
      })
      .from(t.memory)
      .where(
        and(
          eq(t.memory.workspaceId, workspaceId),
          eq(t.memory.repoId, repoId),
          eq(t.memory.kind, 'learning'),
          eq(t.memory.scope, 'repo'),
        ),
      )
      .orderBy(asc(t.memory.createdAt), asc(t.memory.id));
    return rows.map((r) => ({
      content: r.content,
      confidence: r.confidence,
      created_at: r.createdAt.toISOString(),
    }));
  }
}
