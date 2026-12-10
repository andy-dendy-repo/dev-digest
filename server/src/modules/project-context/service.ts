import PQueue from 'p-queue';
import type {
  ContextAttachments,
  ProjectContextDocument,
  ProjectContextDocumentContent,
  ProjectContextListing,
} from '@devdigest/shared';
import { ConflictError, NotFoundError, ValidationError } from '../../platform/errors.js';
import type { AgentsPort } from '../agents/ports.js';
import type { ReposPort } from '../repos/ports.js';
import { EXCLUDED_DIRS } from '../repo-intel/constants.js';
import type { SkillsPort } from '../skills/ports.js';
import {
  compileRoots,
  dedupeFirst,
  docTypeOf,
  sortDocuments,
  validateAttachPaths,
} from './domain.js';
import type {
  ContextAttachmentsPort,
  ContextFilesPort,
  ResolvedContextDoc,
  ResolvedProjectContext,
  SkippedContextDoc,
} from './ports.js';

const READ_CONCURRENCY = 8;

export interface ProjectContextServiceDeps {
  repos: Pick<ReposPort, 'getById'>;
  agents: Pick<AgentsPort, 'getById'>;
  skills: Pick<SkillsPort, 'getById' | 'effectiveForAgent'>;
  attachments: ContextAttachmentsPort;
  files: ContextFilesPort;
  countTokens: (text: string) => number;
  /** Search-root globs deciding which `.md` files are documents. */
  roots: readonly string[];
  now: () => Date;
}

/**
 * Project Context use cases: list and read a repository's documents, attach
 * ordered document paths to agents and skills, and resolve what a review run
 * injects. Reads only the working copy; it has no LLM or network port.
 */
export class ProjectContextService {
  constructor(private deps: ProjectContextServiceDeps) {}

  async list(workspaceId: string, repoId: string): Promise<ProjectContextListing> {
    const repo = await this.requireRepo(workspaceId, repoId);
    const base = {
      roots: [...this.deps.roots],
      scanned_at: this.deps.now().toISOString(),
    };
    if (repo.clonePath === null) {
      return {
        ...base,
        cloning: true,
        files_total: 0,
        tokens_total: 0,
        truncated: false,
        documents: [],
      };
    }

    const compiled = compileRoots(this.deps.roots);
    const entries = await this.deps.files.list(repo.clonePath, {
      match: (rel) => compiled.some((re) => re.test(rel)),
      excludedDirs: EXCLUDED_DIRS,
    });
    if (entries === null) {
      throw new ConflictError('The repository working copy is not available on disk');
    }

    const { documents: capped, truncated } = sortDocuments(
      entries.map((e) => ({ path: e.path, sizeBytes: e.sizeBytes, type: docTypeOf(e.path) })),
    );
    const clonePath = repo.clonePath;
    const queue = new PQueue({ concurrency: READ_CONCURRENCY });
    const [tokens, usedBy] = await Promise.all([
      Promise.all(
        capped.map((d) =>
          queue.add(async () => {
            const res = await this.deps.files.read(clonePath, d.path);
            return res.ok ? this.deps.countTokens(res.text) : null;
          }),
        ),
      ),
      this.deps.attachments.usedByAgents(
        workspaceId,
        capped.map((d) => d.path),
      ),
    ]);

    const documents: ProjectContextDocument[] = capped.map((d, i) => ({
      path: d.path,
      type: d.type,
      tokens: tokens[i] ?? null,
      size_bytes: d.sizeBytes,
      used_by_agents: usedBy.get(d.path) ?? 0,
    }));
    return {
      ...base,
      cloning: false,
      files_total: documents.length,
      tokens_total: documents.reduce((sum, d) => sum + (d.tokens ?? 0), 0),
      truncated,
      documents,
    };
  }

  async document(
    workspaceId: string,
    repoId: string,
    path: string,
  ): Promise<ProjectContextDocumentContent> {
    const repo = await this.requireRepo(workspaceId, repoId);
    if (validateAttachPaths([path], this.deps.roots).length > 0 || repo.clonePath === null) {
      throw new NotFoundError('Document not found');
    }
    const res = await this.deps.files.read(repo.clonePath, path);
    if (!res.ok) throw new NotFoundError('Document not found');
    const usedBy = await this.deps.attachments.usedByAgents(workspaceId, [path]);
    return {
      path,
      type: docTypeOf(path),
      tokens: this.deps.countTokens(res.text),
      content: res.text,
      used_by_agents: usedBy.get(path) ?? 0,
    };
  }

  async getAgentPaths(workspaceId: string, agentId: string): Promise<ContextAttachments> {
    await this.requireAgent(workspaceId, agentId);
    return { paths: await this.deps.attachments.getAgentPaths(agentId) };
  }

  async setAgentPaths(
    workspaceId: string,
    agentId: string,
    paths: string[],
  ): Promise<ContextAttachments> {
    await this.requireAgent(workspaceId, agentId);
    this.assertAttachable(paths);
    await this.deps.attachments.setAgentPaths(agentId, paths);
    return { paths };
  }

  async getSkillPaths(workspaceId: string, skillId: string): Promise<ContextAttachments> {
    await this.requireSkill(workspaceId, skillId);
    return { paths: await this.deps.attachments.getSkillPaths(skillId) };
  }

  async setSkillPaths(
    workspaceId: string,
    skillId: string,
    paths: string[],
  ): Promise<ContextAttachments> {
    await this.requireSkill(workspaceId, skillId);
    this.assertAttachable(paths);
    await this.deps.attachments.setSkillPaths(skillId, paths);
    return { paths };
  }

  /**
   * What a run injects: the agent's own paths first, then each effective skill's
   * in the agent's order, a duplicate kept at its first position. Every path is
   * read from the given repository's working copy; unreadable ones are skipped.
   */
  async forRun(
    workspaceId: string,
    repoId: string,
    agentId: string,
  ): Promise<ResolvedProjectContext> {
    const repo = await this.requireRepo(workspaceId, repoId);
    const [agentPaths, skills] = await Promise.all([
      this.deps.attachments.getAgentPaths(agentId),
      this.deps.skills.effectiveForAgent(agentId),
    ]);
    const skillPaths = await this.deps.attachments.skillPathsFor(skills.map((s) => s.id));

    const sources: { path: string; from: 'agent' | 'skill'; skillName: string | null }[] = [
      ...agentPaths.map((path) => ({ path, from: 'agent' as const, skillName: null })),
      ...skills.flatMap((s) =>
        (skillPaths.get(s.id) ?? []).map((path) => ({
          path,
          from: 'skill' as const,
          skillName: s.name,
        })),
      ),
    ];
    const firstPaths = dedupeFirst(sources.map((s) => s.path));
    const ordered = firstPaths.map((p) => sources.find((s) => s.path === p)!);
    if (ordered.length === 0) return { docs: [], skipped: [] };

    const clonePath = repo.clonePath;
    if (clonePath === null) {
      return { docs: [], skipped: ordered.map((o) => ({ path: o.path, reason: 'missing' as const })) };
    }

    const queue = new PQueue({ concurrency: READ_CONCURRENCY });
    const results = await Promise.all(
      ordered.map((o) => queue.add(async () => this.deps.files.read(clonePath, o.path))),
    );

    const docs: ResolvedContextDoc[] = [];
    const skipped: SkippedContextDoc[] = [];
    ordered.forEach((o, i) => {
      const res = results[i]!;
      if (res.ok) {
        docs.push({
          path: o.path,
          text: res.text,
          tokens: this.deps.countTokens(res.text),
          from: o.from,
          skillName: o.skillName,
        });
      } else {
        skipped.push({ path: o.path, reason: res.reason });
      }
    });
    return { docs, skipped };
  }

  private assertAttachable(paths: string[]): void {
    const invalid = validateAttachPaths(paths, this.deps.roots);
    if (invalid.length > 0) {
      throw new ValidationError('Some paths cannot be attached', { invalid_paths: invalid });
    }
  }

  private async requireRepo(workspaceId: string, repoId: string) {
    const repo = await this.deps.repos.getById(workspaceId, repoId);
    if (!repo) throw new NotFoundError('Repository not found');
    return repo;
  }

  private async requireAgent(workspaceId: string, agentId: string) {
    const agent = await this.deps.agents.getById(workspaceId, agentId);
    if (!agent) throw new NotFoundError('Agent not found');
    return agent;
  }

  private async requireSkill(workspaceId: string, skillId: string) {
    const skill = await this.deps.skills.getById(workspaceId, skillId);
    if (!skill) throw new NotFoundError('Skill not found');
    return skill;
  }
}
