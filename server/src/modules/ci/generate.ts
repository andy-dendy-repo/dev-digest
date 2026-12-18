import { AgentManifest } from '@devdigest/shared';
import type { Agent, CiFile, CiPostAs, CiTrigger, Skill } from '@devdigest/shared';
import { ValidationError } from '../../platform/errors.js';
import {
  AGENTS_DIR,
  MEMORY_PATH,
  PINNED_ACTIONS,
  RUNNER_PACKAGE_JSON,
  RUNNER_PACKAGE_PATH,
  RUNNER_PATH,
  SKILLS_DIR,
  TRIGGER_ORDER,
  WORKFLOW_PATH,
  WORKFLOW_VERSION,
  RESULT_ARTIFACT_NAME,
  RESULT_FILE,
  type CiLearning,
} from './domain.js';

/** Pure generator of the CI bundle: agent DTO + skills + learnings in, files out. */

const FALLBACK_AGENT = 'agent';

/**
 * Lowercase name restricted to `[a-z0-9._-]`: runs of other characters become
 * `-`, leading non-alphanumerics and trailing `-` are trimmed. Empty → `fallback`.
 */
export function slugify(name: string, fallback: string = FALLBACK_AGENT): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^[^a-z0-9]+/, '')
    .replace(/-+$/, '');
  return slug === '' ? fallback : slug;
}

export interface SkillFile {
  slug: string;
  path: string;
  contents: string;
}

/** One file per skill, in the given order; two skills with the same slug are refused. */
export function skillFiles(skills: Skill[]): SkillFile[] {
  const seen = new Map<string, string>();
  return skills.map((skill) => {
    const slug = slugify(skill.name, 'skill');
    const first = seen.get(slug);
    if (first !== undefined) {
      throw new ValidationError(
        `Skills "${first}" and "${skill.name}" both become "${slug}"; rename one of them before exporting`,
      );
    }
    seen.set(slug, skill.name);
    return { slug, path: `${SKILLS_DIR}/${slug}.md`, contents: skill.body };
  });
}

/** The agent manifest, as pretty JSON (valid YAML 1.2, so the runner's YAML parser reads it). */
export function buildManifest(agent: Agent, skillSlugs: string[]): string {
  const manifest = {
    name: agent.name,
    provider: agent.provider,
    model: agent.model,
    system_prompt: agent.system_prompt,
    skills: skillSlugs,
    strategy: agent.strategy,
    ci_fail_on: agent.ci_fail_on,
  };
  return JSON.stringify(manifest, null, 2) + '\n';
}

export function buildMemoryFile(learnings: CiLearning[]): string {
  return learnings
    .map((l) =>
      JSON.stringify({ content: l.content, confidence: l.confidence, created_at: l.created_at }) + '\n',
    )
    .join('');
}

export interface WorkflowOptions {
  triggers: CiTrigger[];
  postAs: CiPostAs;
}

/** Fixed workflow template; identical input gives identical text. */
export function buildWorkflow({ triggers, postAs }: WorkflowOptions): string {
  const types = TRIGGER_ORDER.filter((t) => triggers.includes(t)).join(', ');
  const runner = `.devdigest-base/${RUNNER_PATH}`;
  return (
    [
      `# devdigest-workflow-version: ${WORKFLOW_VERSION}`,
      'name: DevDigest review',
      '',
      'on:',
      '  pull_request:',
      `    types: [${types}]`,
      '',
      'permissions:',
      '  contents: read',
      '  pull-requests: write',
      '',
      'jobs:',
      '  devdigest-review:',
      '    name: devdigest-review',
      '    if: github.event.pull_request.head.repo.full_name == github.repository',
      '    runs-on: ubuntu-latest',
      '    steps:',
      `      - uses: ${PINNED_ACTIONS.checkout}`,
      '        with:',
      '          ref: ${{ github.event.pull_request.base.sha }}',
      '          path: .devdigest-base',
      '          persist-credentials: false',
      `      - uses: ${PINNED_ACTIONS.setupNode}`,
      '        with:',
      "          node-version: '22'",
      '      - name: Run DevDigest review',
      '        run: |',
      `          if [ ! -f ${runner} ]; then`,
      '            echo "::notice::DevDigest is not installed on the base branch yet — skipping review"',
      '            exit 0',
      '          fi',
      `          node ${runner}`,
      '        env:',
      '          OPENROUTER_API_KEY: ${{ secrets.OPENROUTER_API_KEY }}',
      '          GITHUB_TOKEN: ${{ secrets.GITHUB_TOKEN }}',
      `          DEVDIGEST_POST_AS: ${postAs}`,
      '          DEVDIGEST_DIR: ${{ github.workspace }}/.devdigest-base/.devdigest',
      '          PR_NUMBER: ${{ github.event.pull_request.number }}',
      '      - name: Upload DevDigest result',
      '        if: always()',
      `        uses: ${PINNED_ACTIONS.uploadArtifact}`,
      '        with:',
      `          name: ${RESULT_ARTIFACT_NAME}`,
      `          path: ${RESULT_FILE}`,
      '          if-no-files-found: ignore',
    ].join('\n') + '\n'
  );
}

export interface BundleInput {
  agent: Agent;
  skills: Skill[];
  learnings: CiLearning[];
  agentSlug: string;
  triggers: CiTrigger[];
  postAs: CiPostAs;
  runnerBundle: string;
}

/** Every file of the export, in the order the wizard lists them. */
export function buildBundle(input: BundleInput): CiFile[] {
  const skills = skillFiles(input.skills);
  return [
    {
      path: `${AGENTS_DIR}/${input.agentSlug}.yaml`,
      contents: buildManifest(
        input.agent,
        skills.map((s) => s.slug),
      ),
      editable: true,
    },
    ...skills.map((s) => ({ path: s.path, contents: s.contents, editable: true })),
    { path: MEMORY_PATH, contents: buildMemoryFile(input.learnings), editable: false },
    {
      path: RUNNER_PATH,
      contents: input.runnerBundle,
      editable: false,
      bundled: true,
      size_bytes: Buffer.byteLength(input.runnerBundle),
    },
    { path: RUNNER_PACKAGE_PATH, contents: RUNNER_PACKAGE_JSON, editable: false },
    {
      path: WORKFLOW_PATH,
      contents: buildWorkflow({ triggers: input.triggers, postAs: input.postAs }),
      editable: true,
    },
  ];
}

export function editablePaths(files: CiFile[]): string[] {
  return files.filter((f) => f.editable).map((f) => f.path);
}

export interface FileEdit {
  path: string;
  contents: string;
}

function validateManifestEdit(path: string, contents: string): void {
  let parsed: unknown;
  try {
    parsed = JSON.parse(contents);
  } catch {
    throw new ValidationError(
      `"${path}" is not valid JSON; keep the manifest in JSON form (JSON is valid YAML)`,
    );
  }
  const result = AgentManifest.strict().safeParse(parsed);
  if (!result.success) {
    const detail = result.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`).join('; ');
    throw new ValidationError(`"${path}" is not a valid agent manifest: ${detail}`);
  }
  if (result.data.provider !== 'openrouter') {
    throw new ValidationError(`"${path}": CI agents must use the openrouter provider`);
  }
}

/** Replace editable files by the user's edits; any other path, or a bad manifest, is refused. */
export function applyEdits(files: CiFile[], edits: FileEdit[]): CiFile[] {
  const editable = new Set(editablePaths(files));
  const byPath = new Map<string, string>();
  for (const edit of edits) {
    if (!editable.has(edit.path)) {
      throw new ValidationError(`"${edit.path}" is not an editable generated file`);
    }
    if (edit.path.startsWith(`${AGENTS_DIR}/`)) validateManifestEdit(edit.path, edit.contents);
    byPath.set(edit.path, edit.contents);
  }
  return files.map((f) => (byPath.has(f.path) ? { ...f, contents: byPath.get(f.path)! } : f));
}
