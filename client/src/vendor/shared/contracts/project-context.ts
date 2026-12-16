import { z } from 'zod';

/**
 * Project Context (SPEC-01): markdown documents discovered in a repository's
 * working copy and attached, as ordered path lists, to agents and skills.
 */

/** Folder kind a document is filed under (deepest matching directory segment). */
export const ProjectContextDocType = z.enum(['specs', 'docs', 'insights']);
export type ProjectContextDocType = z.infer<typeof ProjectContextDocType>;

export const ProjectContextDocument = z.object({
  /** Repository-relative POSIX path. */
  path: z.string(),
  type: ProjectContextDocType,
  /** cl100k tokens of the raw text; null when the file cannot be read. */
  tokens: z.number().int().nullable(),
  size_bytes: z.number().int().nonnegative(),
  /** Distinct agents (direct or through a skill) that attach this path. */
  used_by_agents: z.number().int().nonnegative(),
});
export type ProjectContextDocument = z.infer<typeof ProjectContextDocument>;

export const ProjectContextListing = z.object({
  /** The glob roots in use. */
  roots: z.array(z.string()),
  scanned_at: z.string(),
  /** True while the repository has no working copy yet. */
  cloning: z.boolean(),
  files_total: z.number().int().nonnegative(),
  tokens_total: z.number().int().nonnegative(),
  /** True when more documents exist than the listing cap. */
  truncated: z.boolean(),
  documents: z.array(ProjectContextDocument),
});
export type ProjectContextListing = z.infer<typeof ProjectContextListing>;

export const ProjectContextDocumentContent = z.object({
  path: z.string(),
  type: ProjectContextDocType,
  tokens: z.number().int(),
  content: z.string(),
  used_by_agents: z.number().int().nonnegative(),
});
export type ProjectContextDocumentContent = z.infer<typeof ProjectContextDocumentContent>;

/** The ordered document paths attached to an agent or a skill. */
export const ContextAttachments = z.object({
  paths: z.array(z.string()),
});
export type ContextAttachments = z.infer<typeof ContextAttachments>;

/** Why an attached document was left out of a run's prompt. */
export const ProjectContextSkipReason = z.enum([
  'missing',
  'not_file',
  'outside_repo',
  'unreadable',
  'over_limit',
]);
export type ProjectContextSkipReason = z.infer<typeof ProjectContextSkipReason>;
