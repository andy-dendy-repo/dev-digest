/**
 * Ports of the project-context module (Application ring). Domain types only.
 */

/** Outcome of reading one working-copy document. */
export type ContextReadResult =
  | { ok: true; text: string }
  | { ok: false; reason: 'missing' | 'not_file' | 'outside_repo' | 'unreadable' | 'over_limit' };

/** A document found by a scan: repository-relative POSIX path and size on disk. */
export interface ContextFileEntry {
  path: string;
  sizeBytes: number;
}

/** Discovery and contained reads over a repository's working copy. */
export interface ContextFilesPort {
  /**
   * Walk `root`, skipping directories named in `excludedDirs`, and return the
   * files whose relative path satisfies `match`. `null` when `root` is missing.
   */
  list(
    root: string,
    opts: { match: (relPath: string) => boolean; excludedDirs: readonly string[] },
  ): Promise<ContextFileEntry[] | null>;
  read(root: string, rel: string): Promise<ContextReadResult>;
}

/** Persistence of the ordered document paths attached to agents and skills. */
export interface ContextAttachmentsPort {
  getAgentPaths(agentId: string): Promise<string[]>;
  /** Replace the agent's list atomically; position is the array index. */
  setAgentPaths(agentId: string, paths: string[]): Promise<void>;
  getSkillPaths(skillId: string): Promise<string[]>;
  setSkillPaths(skillId: string, paths: string[]): Promise<void>;
  /** Paths per skill id (each in saved order); a skill without paths maps to `[]`. */
  skillPathsFor(skillIds: string[]): Promise<Map<string, string[]>>;
  /**
   * Distinct agents of the workspace attaching each path, directly or through a
   * skill link. Every enabled flag is ignored. Each requested path has an entry.
   */
  usedByAgents(workspaceId: string, paths: string[]): Promise<Map<string, number>>;
}

/** A document resolved for a review run. */
export interface ResolvedContextDoc {
  path: string;
  text: string;
  /** cl100k tokens of the raw text — the same number the listing shows. */
  tokens: number;
  from: 'agent' | 'skill';
  skillName: string | null;
}

/** An attached document left out of a run, and why. */
export interface SkippedContextDoc {
  path: string;
  reason: Exclude<ContextReadResult, { ok: true }>['reason'];
}

export interface ResolvedProjectContext {
  docs: ResolvedContextDoc[];
  skipped: SkippedContextDoc[];
}
