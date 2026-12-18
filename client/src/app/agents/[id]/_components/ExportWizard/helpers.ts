import type { CiExportInputBody, CiFile, CiPostAs, CiTrigger } from "@devdigest/shared";
import { TRIGGER_VALUES, WORKFLOWS_DIR } from "./constants";

/** `owner/name`: letters, digits, `-`, `_`, `.`; exactly one `/` (same pattern as the API). */
const REPO_PATTERN = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

export function isValidRepo(repo: string): boolean {
  return REPO_PATTERN.test(repo);
}

export function isWorkflowPath(path: string): boolean {
  return path.startsWith(WORKFLOWS_DIR);
}

/** The path to show first (AC-24): the workflow, else the first file. */
export function initialSelectedPath(files: readonly CiFile[]): string | null {
  return (files.find((f) => isWorkflowPath(f.path)) ?? files[0])?.path ?? null;
}

/** Whether the user may edit a file in the viewer (the runner bundle never). */
export function isEditableFile(file: CiFile): boolean {
  return file.editable && !file.bundled;
}

/** Current text of a file: the user's edit, else the generated contents. */
export function contentsOf(file: CiFile, edits: Readonly<Record<string, string>>): string {
  return edits[file.path] ?? file.contents;
}

export function isEdited(file: CiFile, edits: Readonly<Record<string, string>>): boolean {
  return isEditableFile(file) && file.path in edits && edits[file.path] !== file.contents;
}

/** Edited editable files only, in the shape the export/zip body takes (the diff against generated). */
export function editedFiles(
  files: readonly CiFile[],
  edits: Readonly<Record<string, string>>,
): { path: string; contents: string }[] {
  return files.filter((f) => isEdited(f, edits)).map((f) => ({ path: f.path, contents: edits[f.path]! }));
}

/** The edits map with `path` restored to its generated contents. */
export function withoutEdit(edits: Readonly<Record<string, string>>, path: string): Record<string, string> {
  return Object.fromEntries(Object.entries(edits).filter(([p]) => p !== path));
}

/** The edits map after the user typed `value` into `file`; typing the original back drops the edit. */
export function withEdit(
  edits: Readonly<Record<string, string>>,
  file: CiFile,
  value: string,
): Record<string, string> {
  const rest = withoutEdit(edits, file.path);
  return value === file.contents ? rest : { ...rest, [file.path]: value };
}

/** Triggers after a toggle, kept in the canonical order of `TRIGGER_VALUES`. */
export function toggleTrigger(triggers: readonly CiTrigger[], trigger: CiTrigger): CiTrigger[] {
  const next = triggers.includes(trigger) ? triggers.filter((t) => t !== trigger) : [...triggers, trigger];
  return TRIGGER_VALUES.filter((t) => next.includes(t));
}

export interface WizardChoices {
  repo: string;
  triggers: readonly CiTrigger[];
  postAs: CiPostAs;
}

/** Identity of the inputs a preview was generated from; a change means the preview is stale. */
export function previewKey({ repo, triggers, postAs }: WizardChoices): string {
  return JSON.stringify([repo, triggers, postAs]);
}

/** Body of the preview/export/zip requests. `files` is sent only when something was edited. */
export function requestBody(
  choices: WizardChoices,
  action: "open_pr" | "files",
  files?: readonly { path: string; contents: string }[],
): CiExportInputBody {
  return {
    repo: choices.repo,
    target: "gha",
    action,
    post_as: choices.postAs,
    triggers: [...choices.triggers],
    ...(files && files.length > 0 ? { files: [...files] } : {}),
  };
}

/** "owner/name" → "devdigest-ci-name.zip". */
export function zipFilename(repo: string): string {
  return `devdigest-ci-${repo.split("/")[1] ?? repo}.zip`;
}

/** Size label of the bundled runner, in whole KB (at least 1). */
export function sizeKb(file: CiFile): number {
  return Math.max(1, Math.round((file.size_bytes ?? 0) / 1024));
}
