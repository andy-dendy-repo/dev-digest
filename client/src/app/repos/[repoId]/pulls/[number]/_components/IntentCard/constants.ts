import type { IntentFailureReason, IntentSource } from "@devdigest/shared";

/** Message key per enum member: a new member fails typecheck until it has one. */
export const FAILURE_MESSAGE_KEY = {
  no_provider_key: "intent.failed.no_provider_key",
  provider_error: "intent.failed.provider_error",
  timeout: "intent.failed.timeout",
  invalid_output: "intent.failed.invalid_output",
  github_unavailable: "intent.failed.github_unavailable",
  internal: "intent.failed.internal",
} as const satisfies Record<IntentFailureReason, string>;

export const SOURCE_KIND_KEY = {
  title: "intent.sourceKind.title",
  description: "intent.sourceKind.description",
  files: "intent.sourceKind.files",
  issue: "intent.sourceKind.issue",
  pull: "intent.sourceKind.pull",
  repo_doc: "intent.sourceKind.repo_doc",
  changed_doc: "intent.sourceKind.changed_doc",
  github_doc: "intent.sourceKind.github_doc",
  gist: "intent.sourceKind.gist",
  web_doc: "intent.sourceKind.web_doc",
} as const satisfies Record<IntentSource["kind"], string>;

export const SOURCE_STATUS_KEY = {
  used: "intent.sourceStatus.used",
  truncated: "intent.sourceStatus.truncated",
  unavailable: "intent.sourceStatus.unavailable",
} as const satisfies Record<IntentSource["status"], string>;
