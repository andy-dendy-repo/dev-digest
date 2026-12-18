import type { CiTrigger, CiVerdict } from '@devdigest/shared';

/** Constants and pure types of the Export-to-CI feature (domain ring: no imports but types). */

export const WORKFLOW_VERSION = 1;

/** The only branch the export ever writes to; no input can choose another. */
export const CI_BRANCH = 'devdigest/ci';
export const PR_TITLE = 'Add DevDigest CI review';
export const COMMIT_MESSAGE = 'Add DevDigest CI review';
export const PR_BODY =
  'Adds the DevDigest review agent to this repository as a GitHub Actions workflow.\n\n' +
  'Before merging, set the `OPENROUTER_API_KEY` Actions secret for this repository.';

export const WORKFLOW_FILE = 'devdigest-review.yml';
export const WORKFLOW_PATH = `.github/workflows/${WORKFLOW_FILE}`;
export const AGENTS_DIR = '.devdigest/agents';
export const SKILLS_DIR = '.devdigest/skills';
export const MEMORY_PATH = '.devdigest/memory.jsonl';
export const RUNNER_PATH = '.devdigest/runner/index.js';
export const RUNNER_PACKAGE_PATH = '.devdigest/runner/package.json';
export const RUNNER_PACKAGE_JSON = '{"type":"module"}';

/** Written by the runner into its cwd and uploaded under this artifact name. */
export const RESULT_FILE = 'devdigest-result.json';
export const RESULT_ARTIFACT_NAME = 'devdigest-result';
/** Archive and entry size caps for a downloaded result artifact. */
export const MAX_ARTIFACT_ARCHIVE_BYTES = 1024 * 1024;
export const MAX_ARTIFACT_ENTRY_BYTES = 256 * 1024;
/** Latest completed workflow runs looked at per installation on refresh. */
export const REFRESH_RUNS_PER_PAGE = 50;
export const RUNS_PAGE_SIZE = 100;
export const OVERVIEW_RUNS = 10;

/** Actions pinned to a full commit SHA, with their version comment. */
export const PINNED_ACTIONS = {
  checkout: 'actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1',
  setupNode: 'actions/setup-node@8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce # v7.2.0',
  uploadArtifact: 'actions/upload-artifact@cf430e030ddbb5b0abf93d22962f4752f3646cd9 # v7.0.2',
} as const;

/** Canonical order of workflow triggers (also the order they are written in). */
export const TRIGGER_ORDER: readonly CiTrigger[] = ['opened', 'synchronize', 'reopened'];

/** One `memory` row of kind `learning`, as shipped in `.devdigest/memory.jsonl`. */
export interface CiLearning {
  content: string;
  confidence: number | null;
  created_at: string;
}

/** What `classifyRun` decided to store for one workflow run (no workspace/installation ids yet). */
export interface CiRunDraft {
  repo: string;
  pr_number: number;
  head_sha: string;
  github_run_id: number;
  github_url: string;
  verdict: CiVerdict;
  findings_count: number | null;
  critical: number | null;
  warning: number | null;
  suggestion: number | null;
  cost_usd: number | null;
  duration_ms: number | null;
  ran_at: string | null;
}
