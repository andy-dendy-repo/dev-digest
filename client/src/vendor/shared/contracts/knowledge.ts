import { z } from 'zod';

/**
 * Conformance, Onboarding, Eval, Memory, Conventions, Skills,
 * Agents and their DTOs.
 */

// ---- Conformance ----
export const ConformanceStatus = z.enum(['implemented', 'missing', 'out_of_scope']);
export type ConformanceStatus = z.infer<typeof ConformanceStatus>;

export const ConformanceItem = z.object({
  requirement: z.string(),
  status: ConformanceStatus,
  evidence_file: z.string().nullish(),
  notes: z.string().nullish(),
});
export type ConformanceItem = z.infer<typeof ConformanceItem>;

export const Conformance = z.object({
  spec_id: z.string(),
  spec_title: z.string(),
  items: z.array(ConformanceItem),
  completeness_pct: z.number().min(0).max(100),
});
export type Conformance = z.infer<typeof Conformance>;

// ---- Onboarding ----
export const OnboardingLink = z.object({
  label: z.string(),
  path: z.string(),
});
export type OnboardingLink = z.infer<typeof OnboardingLink>;

export const OnboardingSection = z.object({
  kind: z.string(),
  title: z.string(),
  body: z.string(), // markdown
  diagram: z.string().nullish(), // mermaid
  links: z.array(OnboardingLink),
});
export type OnboardingSection = z.infer<typeof OnboardingSection>;

export const Onboarding = z.object({
  sections: z.array(OnboardingSection),
});
export type Onboarding = z.infer<typeof Onboarding>;

// ---- Eval ----
export const EvalPerTrace = z.object({
  name: z.string(),
  pass: z.boolean(),
  expected: z.unknown(),
  actual: z.unknown(),
});
export type EvalPerTrace = z.infer<typeof EvalPerTrace>;

export const EvalRun = z.object({
  recall: z.number().min(0).max(1),
  precision: z.number().min(0).max(1),
  citation_accuracy: z.number().min(0).max(1),
  traces_passed: z.number().int(),
  traces_total: z.number().int(),
  duration_ms: z.number().int(),
  cost_usd: z.number().nullable(),
  per_trace: z.array(EvalPerTrace),
});
export type EvalRun = z.infer<typeof EvalRun>;

export const EvalOwnerKind = z.enum(['skill', 'agent']);
export type EvalOwnerKind = z.infer<typeof EvalOwnerKind>;

export const EvalCase = z.object({
  id: z.string(),
  owner_kind: EvalOwnerKind,
  owner_id: z.string(),
  name: z.string(),
  input_diff: z.string(),
  input_files: z.unknown(),
  input_meta: z.unknown(),
  expected_output: z.unknown(),
  notes: z.string().nullish(),
});
export type EvalCase = z.infer<typeof EvalCase>;

// ---- Memory ----
export const MemoryScope = z.enum(['repo', 'global', 'team']);
export type MemoryScope = z.infer<typeof MemoryScope>;

export const MemoryKind = z.enum([
  'decision',
  'convention',
  'preference',
  'fact',
  'learning',
]);
export type MemoryKind = z.infer<typeof MemoryKind>;

export const MemorySource = z.object({
  pr: z.number().int().nullish(),
  context: z.string(),
});
export type MemorySource = z.infer<typeof MemorySource>;

export const MemoryItem = z.object({
  content: z.string(),
  scope: MemoryScope,
  kind: MemoryKind,
  confidence: z.number().min(0).max(1),
  sources: z.array(MemorySource),
});
export type MemoryItem = z.infer<typeof MemoryItem>;

// ---- Skills ----
export const SkillType = z.enum(['rubric', 'convention', 'security', 'custom']);
export type SkillType = z.infer<typeof SkillType>;

// 'imported_file' — uploaded .md / .zip archive (M2). Imported sources are
// stored disabled until a user vets and enables them.
export const SkillSource = z.enum(['manual', 'imported_url', 'imported_file', 'extracted', 'community']);
export type SkillSource = z.infer<typeof SkillSource>;

export const Skill = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string(),
  type: SkillType,
  source: SkillSource,
  body: z.string(),
  enabled: z.boolean(),
  version: z.number().int(),
  evidence_files: z.array(z.string()).nullish(),
  created_at: z.string().optional(),
  // Tokens the skill adds to a prompt (its rendered block), counted server-side.
  token_count: z.number().int().optional(),
  // Number of agents that link this skill (enabled or not).
  agent_count: z.number().int().optional(),
});
export type Skill = z.infer<typeof Skill>;

// Skill name = slug used in prompts and logs (kebab-case, like `pr-quality-rubric`).
export const SkillName = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Use kebab-case: lowercase letters, digits and dashes');

/** POST /skills — create a skill (manual, or a confirmed import). */
export const CreateSkillRequest = z.object({
  name: SkillName,
  // The skill's interface: one directive sentence ("Flag…", "Use when…").
  description: z.string().min(1).max(500),
  type: SkillType,
  body: z.string().min(1).max(65_536),
  source: SkillSource.optional(),
  enabled: z.boolean().optional(),
});
export type CreateSkillRequest = z.infer<typeof CreateSkillRequest>;

/** PUT /skills/:id — partial update; a body change bumps the version. */
export const UpdateSkillRequest = CreateSkillRequest.omit({ source: true }).partial();
export type UpdateSkillRequest = z.infer<typeof UpdateSkillRequest>;

/**
 * GET /skills/:id/versions — one immutable body snapshot, newest first. Every
 * body change writes one; a restore writes a NEW version with the old body, so
 * the history is append-only.
 */
export const SkillVersion = z.object({
  version: z.number().int(),
  body: z.string(),
  created_at: z.string(),
  // Tokens this version's block would add to a prompt (current name/description + this body).
  token_count: z.number().int().optional(),
});
export type SkillVersion = z.infer<typeof SkillVersion>;

/** Max text entries / size accepted by the import preview. */
export const SKILL_IMPORT_MAX_ENTRIES = 50;
export const SKILL_IMPORT_MAX_ENTRY_CHARS = 262_144;

/**
 * POST /skills/import/preview — the text entries of an uploaded `.md` file or
 * archive. Archives are unpacked in the browser: executable/binary entries are
 * never read or sent, only their paths (`skipped`).
 */
export const SkillImportRequest = z.object({
  filename: z.string().min(1).max(255),
  entries: z
    .array(
      z.object({
        path: z.string().min(1).max(512),
        content: z.string().max(SKILL_IMPORT_MAX_ENTRY_CHARS),
      }),
    )
    .min(1)
    .max(SKILL_IMPORT_MAX_ENTRIES),
  skipped: z.array(z.string().max(512)).max(1000).default([]),
});
export type SkillImportRequest = z.infer<typeof SkillImportRequest>;

/** What an import would save, shown for confirmation. Nothing is stored. */
export const SkillImportPreview = z.object({
  draft: z.object({
    name: z.string(),
    description: z.string(),
    type: SkillType,
    body: z.string(),
  }),
  core_path: z.string(),
  ignored: z.array(z.object({ path: z.string(), reason: z.enum(['not_core', 'not_text']) })),
});
export type SkillImportPreview = z.infer<typeof SkillImportPreview>;

export const CommunitySkill = z.object({
  name: z.string(),
  repo: z.string(),
  stars: z.number().int(),
  lang: z.string(),
  desc: z.string(),
});
export type CommunitySkill = z.infer<typeof CommunitySkill>;

// ---- Conventions (M2) ----
/** Review state of an extracted convention. Re-scan replaces only `pending`. */
export const ConventionStatus = z.enum(['pending', 'accepted', 'rejected']);
export type ConventionStatus = z.infer<typeof ConventionStatus>;

export const ConventionCandidate = z.object({
  id: z.string(),
  rule: z.string(),
  evidence_path: z.string(),
  evidence_snippet: z.string(),
  confidence: z.number().min(0).max(1),
  /** Derived: `status === 'accepted'`. */
  accepted: z.boolean(),
  status: ConventionStatus,
  /** 1-based lines of the snippet in the evidence file (set by the grounding check). */
  evidence_start_line: z.number().int().nullish(),
  evidence_end_line: z.number().int().nullish(),
  created_at: z.string().optional(),
});
export type ConventionCandidate = z.infer<typeof ConventionCandidate>;

/** GET /repos/:id/conventions — candidates (confidence desc) + when the last scan ran. */
export const ConventionsView = z.object({
  candidates: z.array(ConventionCandidate),
  last_scan_at: z.string().nullable(),
});
export type ConventionsView = z.infer<typeof ConventionsView>;

/** POST /repos/:id/conventions/extract — one model call over code-picked samples. */
export const ConventionExtractResult = z.object({
  candidates: z.array(ConventionCandidate),
  /** Files sent to the model (root configs + ranked samples). */
  sampled_files: z.number().int(),
  /** Candidates dropped by the grounding check (file or snippet not found). */
  dropped: z.number().int(),
});
export type ConventionExtractResult = z.infer<typeof ConventionExtractResult>;

/** PATCH /conventions/:id — edit the rule text and/or accept / reject. */
export const UpdateConventionRequest = z
  .object({
    rule: z.string().trim().min(1).max(500).optional(),
    status: ConventionStatus.optional(),
  })
  .refine((b) => b.rule !== undefined || b.status !== undefined, {
    message: 'Provide rule and/or status',
  });
export type UpdateConventionRequest = z.infer<typeof UpdateConventionRequest>;

/** PATCH /repos/:id/conventions — set one status on many candidates (e.g. Deselect all). */
export const BulkConventionStatusRequest = z.object({
  ids: z.array(z.string().uuid()).min(1).max(500),
  status: ConventionStatus,
});
export type BulkConventionStatusRequest = z.infer<typeof BulkConventionStatusRequest>;

/** GET /repos/:id/conventions/skill-draft — a skill built from the ACCEPTED candidates only. */
export const ConventionSkillDraft = z.object({
  name: z.string(),
  description: z.string(),
  type: SkillType,
  body: z.string(),
  convention_ids: z.array(z.string()),
});
export type ConventionSkillDraft = z.infer<typeof ConventionSkillDraft>;

/**
 * POST /repos/:id/conventions/skill — save the (edited) draft as a skill with
 * type `convention` and source `extracted`. Every id must be accepted in this repo.
 */
export const CreateConventionSkillRequest = z.object({
  name: SkillName,
  description: z.string().trim().min(1).max(500),
  type: SkillType.default('convention'),
  body: z.string().min(1).max(65_536),
  enabled: z.boolean().default(true),
  convention_ids: z.array(z.string().uuid()).min(1).max(500),
});
export type CreateConventionSkillRequest = z.input<typeof CreateConventionSkillRequest>;

// ---- Agents ----
// 'openrouter' routes through the OpenAI-compatible API (OpenAIProvider with a
// custom baseURL) — used by the CI runner for cheap models (DeepSeek/GLM/MiniMax).
export const Provider = z.enum(['openai', 'anthropic', 'openrouter']);
export type Provider = z.infer<typeof Provider>;

// Review execution strategy (matches @devdigest/reviewer-core's ReviewStrategy):
//  - single-pass: send the WHOLE diff in ONE model call (default)
//  - map-reduce:  one model call PER changed file (for very large diffs)
//  - auto:        single-pass, switching to map-reduce when the diff is large
export const ReviewStrategy = z.enum(['single-pass', 'map-reduce', 'auto']);
export type ReviewStrategy = z.infer<typeof ReviewStrategy>;

// CI gate policy — when a review should BLOCK (REQUEST_CHANGES + fail the check)
// vs just comment. Deterministic from finding severities, NOT the model's verdict:
//  - never:    never block, always comment (advisory only)
//  - critical: block iff >=1 CRITICAL finding (default)
//  - warning:  block iff >=1 WARNING or CRITICAL finding
//  - any:      block iff >=1 finding of any severity
export const CiFailOn = z.enum(['never', 'critical', 'warning', 'any']);
export type CiFailOn = z.infer<typeof CiFailOn>;

export const Agent = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string(),
  provider: Provider,
  model: z.string(),
  system_prompt: z.string(),
  output_schema: z.unknown().nullish(),
  enabled: z.boolean(),
  version: z.number().int(),
  strategy: ReviewStrategy.default('single-pass'),
  ci_fail_on: CiFailOn.default('critical'),
  // Inject repo-intel context (repo skeleton + callers + rank note) into this
  // agent's review prompt. Default on; gated again by the global flag.
  repo_intel: z.boolean().default(true),
  // Skills that take part in this agent's runs (enabled for the agent AND globally).
  skill_count: z.number().int().optional(),
});
export type Agent = z.infer<typeof Agent>;

export const AgentSkillLink = z.object({
  agent_id: z.string(),
  skill_id: z.string(),
  order: z.number().int(),
  // Per-agent on/off. Order is kept for disabled links too.
  enabled: z.boolean().default(true),
});
export type AgentSkillLink = z.infer<typeof AgentSkillLink>;

/** GET /agents/:id/skills — a linked skill with what the Skills tab shows. */
export const AgentSkillView = AgentSkillLink.extend({
  name: z.string(),
  description: z.string(),
  type: SkillType,
  source: SkillSource,
  // The skill's global switch; a globally disabled skill never runs.
  skill_enabled: z.boolean(),
});
export type AgentSkillView = z.infer<typeof AgentSkillView>;

/** PUT /agents/:id/skills — the full ordered list of linked skills. */
export const SetAgentSkillsRequest = z.object({
  skills: z
    .array(z.object({ skill_id: z.string().uuid(), enabled: z.boolean() }))
    .max(200)
    .refine((xs) => new Set(xs.map((x) => x.skill_id)).size === xs.length, {
      message: 'Each skill may appear once',
    }),
});
export type SetAgentSkillsRequest = z.infer<typeof SetAgentSkillsRequest>;

// The immutable config snapshot captured in `agent_versions` whenever an agent's
// config changes (everything but `enabled`). Mirrors the shape written by the
// agents repository — provider/model/prompt/output_schema/strategy/gate/repo_intel
// plus the ordered skill ids linked at snapshot time. Used for reproducibility
// (eval replays a past version) and for surfacing an agent's edit history.
export const AgentVersionConfig = z.object({
  provider: Provider,
  model: z.string(),
  system_prompt: z.string(),
  output_schema: z.unknown().nullish(),
  strategy: ReviewStrategy,
  ci_fail_on: CiFailOn,
  repo_intel: z.boolean(),
  skills: z.array(z.string()),
});
export type AgentVersionConfig = z.infer<typeof AgentVersionConfig>;

export const AgentVersion = z.object({
  agent_id: z.string(),
  version: z.number().int(),
  config: AgentVersionConfig,
  created_at: z.string(),
});
export type AgentVersion = z.infer<typeof AgentVersion>;
