import type { CiPostAs, CiTarget, CiTrigger } from "@devdigest/shared";

/** Wizard steps in order; `steps.<key>` labels live in messages/en/ci.json. */
export const STEP_KEYS = ["target", "preview", "configure", "install"] as const;
export type StepKey = (typeof STEP_KEYS)[number];
export const STEP_INDEX = { target: 0, preview: 1, configure: 2, install: 3 } as const satisfies Record<StepKey, number>;

/** Export targets; only GitHub Actions is available today. */
export const TARGETS: readonly { key: CiTarget; icon: "Workflow" | "Boxes" | "Wrench" | "Code"; available: boolean }[] = [
  { key: "gha", icon: "Workflow", available: true },
  { key: "circle", icon: "Boxes", available: false },
  { key: "jenkins", icon: "Wrench", available: false },
  { key: "cli", icon: "Code", available: false },
];

export const TRIGGER_VALUES: readonly CiTrigger[] = ["opened", "synchronize", "reopened"];
export const DEFAULT_TRIGGERS: readonly CiTrigger[] = ["opened", "synchronize"];

export const POST_AS_VALUES: readonly CiPostAs[] = ["github_review", "pr_comment", "none"];
export const DEFAULT_POST_AS: CiPostAs = "github_review";

/** Where generated files live in the target repository. */
export const WORKFLOWS_DIR = ".github/workflows/";
export const MEMORY_PATH = ".devdigest/memory.jsonl";
export const RUNNER_PACKAGE_PATH = ".devdigest/runner/package.json";

/** Secrets whose missing value needs the `gh secret set` hint. */
export const OPENROUTER_SECRET = "OPENROUTER_API_KEY";

/** The datalist id tying the repository input to the imported repos. */
export const REPO_LIST_ID = "ci-wizard-repos";

export const MODAL_WIDTH = 880;
