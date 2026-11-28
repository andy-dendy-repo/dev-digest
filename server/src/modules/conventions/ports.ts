import type { ConventionStatus, LLMProvider, Provider, Skill } from '@devdigest/shared';
import type { CloneReader } from '../repo-intel/ports.js';
import type { ReposPort } from '../repos/ports.js';
import type { SettingsReader } from '../settings/ports.js';
import type { CreateSkillInput } from '../skills/domain.js';

/**
 * Ports of the conventions module (Application ring). Domain types only: the
 * Drizzle implementation (`repository.ts`) maps rows to `ConventionRecord`.
 */

/** A stored convention (`conventions` row, camelCase). */
export interface ConventionRecord {
  id: string;
  workspaceId: string;
  repoId: string | null;
  rule: string;
  evidencePath: string | null;
  evidenceSnippet: string | null;
  evidenceStartLine: number | null;
  evidenceEndLine: number | null;
  confidence: number | null;
  status: ConventionStatus;
  createdAt: Date;
}

/** A grounded candidate, ready to store as `pending`. */
export interface NewConvention {
  rule: string;
  evidencePath: string;
  evidenceSnippet: string;
  evidenceStartLine: number;
  evidenceEndLine: number;
  confidence: number;
}

export interface ConventionPatch {
  rule?: string;
  status?: ConventionStatus;
}

/** Conventions of a repo. Every query is scoped by `workspaceId`. */
export interface ConventionsPort {
  /** All candidates of the repo: confidence desc, then oldest first. */
  listByRepo(workspaceId: string, repoId: string): Promise<ConventionRecord[]>;
  /**
   * Re-scan, atomically: delete the repo's `pending` rows, then insert `rows`
   * except those that match a decided (accepted / rejected) one by normalised
   * rule or by identical evidence (file + lines). Returns how many were inserted.
   */
  replacePending(workspaceId: string, repoId: string, rows: NewConvention[]): Promise<number>;
  update(workspaceId: string, id: string, patch: ConventionPatch): Promise<ConventionRecord | undefined>;
  /** Set `status` on the given ids of the repo; returns how many rows changed. */
  setStatus(workspaceId: string, repoId: string, ids: string[], status: ConventionStatus): Promise<number>;
}

/** The skills use case, as far as this module needs it. */
export interface SkillWriter {
  create(workspaceId: string, input: CreateSkillInput & { evidenceFiles?: string[] }): Promise<Skill>;
  nameTaken(workspaceId: string, name: string): Promise<boolean>;
}

export interface ConventionsServiceDeps {
  conventions: ConventionsPort;
  repos: Pick<ReposPort, 'getById'>;
  /** Ranked sample paths (`repoIntel.getConventionSamples`). Never calls a model. */
  samples: (repoId: string, n: number) => Promise<string[]>;
  clone: Pick<CloneReader, 'readFile'>;
  settings: SettingsReader;
  llm: (id: Provider) => Promise<LLMProvider>;
  skills: SkillWriter;
}
