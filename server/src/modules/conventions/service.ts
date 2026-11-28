import type {
  ConventionCandidate,
  ConventionExtractResult,
  ConventionSkillDraft,
  ConventionStatus,
  ConventionsView,
  Skill,
} from '@devdigest/shared';
import {
  ConfigError,
  ConflictError,
  ExternalServiceError,
  NotFoundError,
  ValidationError,
} from '../../platform/errors.js';
import { resolveFeatureModel } from '../settings/feature-models.js';
import { ConventionExtraction, type CreateConventionSkillInput, type UpdateConventionInput } from './domain.js';
import {
  CONFIG_FILES,
  SAMPLE_COUNT,
  buildExtractionMessages,
  buildSkillDraft,
  freeSkillName,
  groundCandidates,
  toCandidateDto,
  type SampledFile,
} from './helpers.js';
import type { ConventionRecord, ConventionsServiceDeps } from './ports.js';

/** Longest provider error text shown to the user. */
const MAX_ERROR_CHARS = 300;

/**
 * M2 — conventions extractor. One run = files picked by code (root configs +
 * ranked samples) → ONE structured model call → the grounding check in code →
 * stored as `pending`. Users accept / reject / edit; the accepted ones become a
 * `convention` skill with source `extracted`.
 */
export class ConventionsService {
  constructor(private deps: ConventionsServiceDeps) {}

  async list(workspaceId: string, repoId: string): Promise<ConventionsView> {
    await this.repoOrThrow(workspaceId, repoId);
    return this.view(workspaceId, repoId);
  }

  async extract(workspaceId: string, repoId: string): Promise<ConventionExtractResult> {
    const repo = await this.repoOrThrow(workspaceId, repoId);
    if (!repo.clonePath) {
      throw new ConflictError('The repo is not cloned yet. Sync it, then run extraction.');
    }
    const samplePaths = await this.deps.samples(repoId, SAMPLE_COUNT);
    if (samplePaths.length === 0) {
      throw new ValidationError(
        "The repo isn't indexed yet, so there are no files to sample. Wait for indexing to finish, then run extraction.",
      );
    }
    const files = await this.readFiles(repo.clonePath, samplePaths);
    if (!files.some((f) => f.kind === 'sample')) {
      throw new ValidationError('None of the sampled files could be read from the clone. Re-sync the repo.');
    }

    const raw = await this.callModel(workspaceId, repo.fullName, files);
    const { kept, dropped } = groundCandidates(raw, new Map(files.map((f) => [f.path, f.content])));
    await this.deps.conventions.replacePending(workspaceId, repoId, kept);
    const { candidates } = await this.view(workspaceId, repoId);
    return { candidates, sampled_files: files.length, dropped };
  }

  async update(workspaceId: string, id: string, patch: UpdateConventionInput): Promise<ConventionCandidate> {
    const row = await this.deps.conventions.update(workspaceId, id, {
      ...(patch.rule !== undefined ? { rule: patch.rule.trim() } : {}),
      ...(patch.status !== undefined ? { status: patch.status } : {}),
    });
    if (!row) throw new NotFoundError('Convention not found');
    return toCandidateDto(row);
  }

  async setStatus(
    workspaceId: string,
    repoId: string,
    ids: string[],
    status: ConventionStatus,
  ): Promise<ConventionsView> {
    await this.repoOrThrow(workspaceId, repoId);
    await this.deps.conventions.setStatus(workspaceId, repoId, ids, status);
    return this.view(workspaceId, repoId);
  }

  /** A skill draft from the ACCEPTED conventions of the repo (422 when none). */
  async skillDraft(workspaceId: string, repoId: string): Promise<ConventionSkillDraft> {
    const repo = await this.repoOrThrow(workspaceId, repoId);
    const all = await this.deps.conventions.listByRepo(workspaceId, repoId);
    if (!all.some((c) => c.status === 'accepted')) {
      throw new ValidationError('Accept at least one convention to build a skill.');
    }
    const name = await freeSkillName(repo.name, (n) => this.deps.skills.nameTaken(workspaceId, n));
    const draft = buildSkillDraft(name, repo.name, all);
    return { name, description: draft.description, type: 'convention', body: draft.body, convention_ids: draft.ids };
  }

  /**
   * Save the (edited) draft as a skill — `source: extracted`, `evidence_files`
   * = the conventions' files. Every id must be an accepted convention of the repo.
   */
  async createSkill(workspaceId: string, repoId: string, input: CreateConventionSkillInput): Promise<Skill> {
    await this.repoOrThrow(workspaceId, repoId);
    const byId = new Map(
      (await this.deps.conventions.listByRepo(workspaceId, repoId)).map((c) => [c.id, c]),
    );
    const chosen = [...new Set(input.convention_ids)].map((id) => byId.get(id));
    const accepted = chosen.filter((c): c is ConventionRecord => c?.status === 'accepted');
    if (accepted.length !== chosen.length) {
      throw new ValidationError('Only accepted conventions of this repo can go into the skill.');
    }
    const evidenceFiles = [...new Set(accepted.flatMap((c) => (c.evidencePath ? [c.evidencePath] : [])))];
    return this.deps.skills.create(workspaceId, {
      name: input.name,
      description: input.description,
      type: input.type,
      body: input.body,
      source: 'extracted',
      enabled: input.enabled,
      evidenceFiles,
    });
  }

  // -------------------------------------------------------------------------

  private async repoOrThrow(workspaceId: string, repoId: string) {
    const repo = await this.deps.repos.getById(workspaceId, repoId);
    if (!repo) throw new NotFoundError('Repo not found');
    return repo;
  }

  private async view(workspaceId: string, repoId: string): Promise<ConventionsView> {
    const rows = await this.deps.conventions.listByRepo(workspaceId, repoId);
    const last = rows.reduce<Date | null>((acc, r) => (!acc || r.createdAt > acc ? r.createdAt : acc), null);
    return { candidates: rows.map(toCandidateDto), last_scan_at: last?.toISOString() ?? null };
  }

  /** Root configs that exist, then the ranked samples that can be read. */
  private async readFiles(clonePath: string, samplePaths: string[]): Promise<SampledFile[]> {
    const read = async (path: string, kind: SampledFile['kind']) => {
      const content = await this.deps.clone.readFile(clonePath, path);
      return content === null ? null : { path, content, kind };
    };
    const configs = await Promise.all(CONFIG_FILES.map((p) => read(p, 'config')));
    const samples = await Promise.all(samplePaths.map((p) => read(p, 'sample')));
    return [...configs, ...samples].filter((f): f is SampledFile => f !== null);
  }

  /** The one model call of a run. Provider failures become a readable 502. */
  private async callModel(workspaceId: string, repoFullName: string, files: SampledFile[]) {
    const { provider, model } = await resolveFeatureModel(this.deps.settings, workspaceId, 'conventions');
    try {
      const llm = await this.deps.llm(provider);
      const res = await llm.completeStructured({
        model,
        schema: ConventionExtraction,
        schemaName: 'ConventionExtraction',
        messages: buildExtractionMessages(repoFullName, files),
        timeoutMs: 120_000,
      });
      return res.data.conventions;
    } catch (err) {
      // A missing key is a setup problem with a safe, actionable message.
      if (err instanceof ConfigError) throw err;
      const reason = err instanceof Error ? err.message : String(err);
      throw new ExternalServiceError(
        `The ${provider} model (${model}) call failed: ${reason.slice(0, MAX_ERROR_CHARS)}`,
      );
    }
  }
}
