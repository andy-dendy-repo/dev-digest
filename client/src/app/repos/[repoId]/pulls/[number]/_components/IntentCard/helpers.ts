import type {
  IntentFailureReason,
  IntentSource,
  PrIntentRecord,
  PrIntentResponse,
} from "@devdigest/shared";
import { githubBlobUrl } from "@/lib/github-urls";

/** What the card renders; `loading` is "no response yet", `deriving` is "the server is working". */
export type IntentView =
  | { state: "loading" }
  | { state: "none" }
  | { state: "deriving" }
  | { state: "failed"; reason: IntentFailureReason }
  | { state: "ready" | "stale"; record: PrIntentRecord };

export function intentViewState(response: PrIntentResponse | undefined): IntentView {
  if (!response) return { state: "loading" };
  switch (response.status) {
    case "ready":
    case "stale":
      return { state: response.status, record: response.intent };
    case "failed":
      return { state: "failed", reason: response.reason };
    case "deriving":
      return { state: "deriving" };
    case "none":
      return { state: "none" };
  }
}

const DOC_PATH_KINDS: ReadonlySet<IntentSource["kind"]> = new Set(["repo_doc", "changed_doc"]);

/** Where to read the original: repo docs at the head commit, everything else at its own URL. */
export function sourceHref(
  source: Pick<IntentSource, "kind" | "ref">,
  repoFullName: string | null,
  headSha: string | null,
): string | null {
  if (DOC_PATH_KINDS.has(source.kind)) {
    return repoFullName && headSha ? githubBlobUrl(repoFullName, headSha, source.ref) : null;
  }
  return /^https?:\/\//i.test(source.ref) ? source.ref : null;
}

/** Kinds whose text the model actually read (title/description/files are the PR itself). Exhaustive: a new kind must be classified. */
const READS_EXTERNAL_TEXT = {
  title: false,
  description: false,
  files: false,
  issue: true,
  pull: true,
  repo_doc: true,
  changed_doc: true,
  github_doc: true,
  gist: true,
  web_doc: true,
} as const satisfies Record<IntentSource["kind"], boolean>;
const READ_KINDS: ReadonlySet<IntentSource["kind"]> = new Set(
  (Object.keys(READS_EXTERNAL_TEXT) as IntentSource["kind"][]).filter((k) => READS_EXTERNAL_TEXT[k]),
);

/** No description and no readable ticket/plan: the intent comes from the title and changed files only. */
export function isTitleOnly(prBody: string | null | undefined, record: PrIntentRecord): boolean {
  if ((prBody ?? "").trim().length > 0) return false;
  return !record.sources.some((s) => READ_KINDS.has(s.kind) && s.status !== "unavailable");
}
