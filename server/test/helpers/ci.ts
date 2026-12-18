import type { CiInstallation } from '@devdigest/shared';
import type {
  CiAgentRunInsert,
  CiRunInsert,
  CiStore,
  InstallationWithAgent,
  UpsertInstallationInput,
} from '../../src/modules/ci/ports.js';

/** In-memory `CiStore` for hermetic CI service tests. Records every write. */
export class FakeCiStore implements CiStore {
  installations: InstallationWithAgent[] = [];
  /** Returned by `installationOfOtherAgent`. */
  other: { agentName: string } | null = null;
  /** Returned by `findInstallation`. */
  existing: CiInstallation | null = null;
  known = new Set<number>();
  upserts: UpsertInstallationInput[] = [];
  recorded: { run: CiRunInsert; agentRun: CiAgentRunInsert }[] = [];
  lastIngested: string[] = [];
  knownQueries: number[][] = [];

  async findInstallation(): Promise<CiInstallation | null> {
    return this.existing;
  }
  async installationOfOtherAgent(): Promise<{ agentName: string } | null> {
    return this.other;
  }
  async upsertInstallation(input: UpsertInstallationInput): Promise<CiInstallation> {
    this.upserts.push(input);
    return {
      id: 'inst-new',
      agent_id: input.agentId,
      repo: input.repo,
      target_type: input.targetType,
      installed_at: '2026-12-18T00:00:00.000Z',
      repo_github_id: input.repoGithubId,
      post_as: input.postAs,
      triggers: input.triggers,
      agent_slug: input.agentSlug,
      workflow_version: input.workflowVersion,
      pr_url: input.prUrl,
    };
  }
  async listInstallations(): Promise<InstallationWithAgent[]> {
    return this.installations;
  }
  async overview(): Promise<never> {
    throw new Error('not used');
  }
  async listRuns(): Promise<never[]> {
    return [];
  }
  async knownRunIds(ids: number[]): Promise<Set<number>> {
    this.knownQueries.push(ids);
    return new Set(ids.filter((i) => this.known.has(i)));
  }
  async recordRun(run: CiRunInsert, agentRun: CiAgentRunInsert): Promise<'inserted' | 'known'> {
    this.recorded.push({ run, agentRun });
    return 'inserted';
  }
  async setLastIngested(installationId: string): Promise<void> {
    this.lastIngested.push(installationId);
  }
  async repoLearnings(): Promise<never[]> {
    return [];
  }
}
