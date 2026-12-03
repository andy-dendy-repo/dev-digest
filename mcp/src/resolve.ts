import type { ApiClient } from './api/client.js';
import { McpToolError } from './api/errors.js';
import type { ApiAgent } from './contracts.js';

/**
 * Turning the identifiers a human uses — `acme/payments-api`, PR 482,
 * "Security Reviewer" — into the uuids the API wants.
 *
 * Keeping uuids out of tool inputs is the point: an agent cannot guess one, and
 * asking it to fetch one first turns every call into a chain. The cost is these
 * lookups, so they are cached for a minute — without that, each
 * `run_agent_on_pr` would spend 2-3 extra requests from a 120/minute budget
 * shared with the user's browser.
 */
const CACHE_TTL_MS = 60_000;

interface CacheEntry<T> {
  value: T;
  at: number;
}

export class Resolver {
  private repos: CacheEntry<Map<string, string>> | null = null;
  private agents: CacheEntry<ApiAgent[]> | null = null;

  constructor(
    private readonly client: ApiClient,
    private readonly now: () => number = Date.now,
  ) {}

  private fresh<T>(entry: CacheEntry<T> | null): T | null {
    if (!entry) return null;
    return this.now() - entry.at < CACHE_TTL_MS ? entry.value : null;
  }

  /** `owner/name` → repo uuid. */
  async repoId(fullName: string): Promise<string> {
    let byName = this.fresh(this.repos);
    if (!byName) {
      const repos = await this.client.listRepos();
      byName = new Map(repos.map((r) => [r.full_name.toLowerCase(), r.id]));
      this.repos = { value: byName, at: this.now() };
    }
    const id = byName.get(fullName.toLowerCase());
    if (id) return id;

    const known = [...byName.keys()];
    throw new McpToolError(
      known.length === 0
        ? `DevDigest has no repositories imported yet, so "${fullName}" cannot be used. Import one in the DevDigest UI first.`
        : `DevDigest does not know the repository "${fullName}". Imported repositories: ${known.join(', ')}.`,
    );
  }

  /** repo uuid + GitHub PR number → pull uuid. */
  async pullId(repoId: string, repoName: string, number: number): Promise<string> {
    const pull = await this.client.pullByNumber(repoId, number);
    if (!pull.id) {
      throw new McpToolError(
        `DevDigest knows pull request #${number} of ${repoName} but has not stored an id for it. ` +
          'Open the repository in the DevDigest UI to sync it, then try again.',
      );
    }
    return pull.id;
  }

  /**
   * Agent name (or uuid) → agent.
   *
   * Names carry no uniqueness constraint in the schema, so an ambiguous name is
   * reported with the candidates rather than resolved by guessing.
   */
  async agent(nameOrId: string): Promise<ApiAgent> {
    let all = this.fresh(this.agents);
    if (!all) {
      all = await this.client.listAgents();
      this.agents = { value: all, at: this.now() };
    }

    const byId = all.find((a) => a.id === nameOrId);
    if (byId) return byId;

    const wanted = nameOrId.trim().toLowerCase();
    const matches = all.filter((a) => a.name.trim().toLowerCase() === wanted);
    if (matches.length === 1) return matches[0]!;
    if (matches.length > 1) {
      throw new McpToolError(
        `More than one agent is named "${nameOrId}". Pass one of these ids instead: ` +
          `${matches.map((a) => `${a.name} (${a.id})`).join(', ')}.`,
      );
    }

    const names = all.map((a) => (a.enabled ? a.name : `${a.name} (disabled)`));
    throw new McpToolError(
      names.length === 0
        ? 'This DevDigest workspace has no reviewer agents configured. Create one in the DevDigest UI first.'
        : `DevDigest has no agent called "${nameOrId}". Configured agents: ${names.join(', ')}. ` +
          'Call list_agents to see them with their descriptions.',
    );
  }

  /** Both halves of a PR address at once — every write-path tool needs them. */
  async pull(repoFullName: string, number: number): Promise<{ repoId: string; prId: string }> {
    const repoId = await this.repoId(repoFullName);
    const prId = await this.pullId(repoId, repoFullName, number);
    return { repoId, prId };
  }
}
