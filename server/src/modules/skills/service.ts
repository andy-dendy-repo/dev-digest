import type { Skill, SkillImportPreview, SkillVersion } from '@devdigest/shared';
import { ConflictError } from '../../platform/errors.js';
import type { CreateSkillWithEvidence, SkillImportInput, UpdateSkillInput } from './domain.js';
import { isUntrustedSource, toSkillVersionDto, withTokenCount } from './helpers.js';
import { parseSkillImport } from './import-parser.js';
import type { SkillsServiceDeps } from './ports.js';

/**
 * M2 — skills service. A skill is text only (name · description · type · body)
 * that agents link and the run executor injects into the prompt. The DB is the
 * source of truth; a body change is versioned in `skill_versions`.
 */
export class SkillsService {
  constructor(private deps: SkillsServiceDeps) {}

  private get repo() {
    return this.deps.skills;
  }

  private withTokens = (skill: Skill): Skill => withTokenCount(skill, this.deps.countTokens);

  async list(workspaceId: string): Promise<Skill[]> {
    return (await this.repo.list(workspaceId)).map(this.withTokens);
  }

  async get(workspaceId: string, id: string): Promise<Skill | undefined> {
    const skill = await this.repo.getById(workspaceId, id);
    return skill && this.withTokens(skill);
  }

  /**
   * Create a skill. Imported sources are always stored disabled (vetting gate):
   * someone else's text must be enabled by a user before it reaches a prompt.
   */
  async create(
    workspaceId: string,
    input: CreateSkillWithEvidence,
  ): Promise<Skill> {
    await this.assertNameFree(workspaceId, input.name);
    const source = input.source ?? 'manual';
    const skill = await this.repo.insert({
      workspaceId,
      name: input.name,
      description: input.description,
      type: input.type,
      source,
      body: input.body,
      enabled: isUntrustedSource(source) ? false : (input.enabled ?? true),
      ...(input.evidenceFiles ? { evidenceFiles: input.evidenceFiles } : {}),
    });
    return this.withTokens(skill);
  }

  async update(workspaceId: string, id: string, patch: UpdateSkillInput): Promise<Skill | undefined> {
    if (patch.name !== undefined) await this.assertNameFree(workspaceId, patch.name, id);
    const skill = await this.repo.update(workspaceId, id, patch);
    return skill && this.withTokens(skill);
  }

  /** Body history, newest first; undefined when the skill is not in the workspace. */
  async listVersions(workspaceId: string, id: string): Promise<SkillVersion[] | undefined> {
    const skill = await this.repo.getById(workspaceId, id);
    if (!skill) return undefined;
    const versions = (await this.repo.listVersions(workspaceId, id)) ?? [];
    return versions.map((v) => toSkillVersionDto(v, skill, this.deps.countTokens));
  }

  /**
   * Make an old body current again. History stays append-only: the old body is
   * saved as a NEW version (current + 1). Restoring the body that is already
   * current changes nothing. Undefined when the skill or version is missing.
   */
  async restoreVersion(workspaceId: string, id: string, version: number): Promise<Skill | undefined> {
    const snapshot = await this.repo.getVersion(workspaceId, id, version);
    if (!snapshot) return undefined;
    return this.update(workspaceId, id, { body: snapshot.body });
  }

  async delete(workspaceId: string, id: string): Promise<boolean> {
    return this.repo.deleteById(workspaceId, id);
  }

  /** Parse an upload into a draft for confirmation. Stores nothing. */
  previewImport(input: SkillImportInput): SkillImportPreview {
    return parseSkillImport(input);
  }

  private async assertNameFree(workspaceId: string, name: string, exceptId?: string) {
    if (await this.repo.nameTaken(workspaceId, name, exceptId)) {
      throw new ConflictError(`A skill named "${name}" already exists`);
    }
  }
}
