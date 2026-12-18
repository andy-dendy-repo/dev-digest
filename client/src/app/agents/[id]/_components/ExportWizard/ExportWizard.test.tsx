import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, within, waitFor } from "@testing-library/react";
import type { Agent, CiPreview } from "@devdigest/shared";
import { renderWithProviders } from "@/test/render";

const h = vi.hoisted(() => ({
  post: vi.fn(),
  blob: vi.fn(),
  download: vi.fn(),
}));

vi.mock("@/lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api")>();
  return { ...actual, api: { ...actual.api, post: h.post }, apiFetchBlob: h.blob };
});
vi.mock("@/lib/download", () => ({ downloadBlob: h.download }));
vi.mock("@/lib/hooks/repos", () => ({
  useRepos: () => ({ data: [{ id: "r1", full_name: "acme/api" }] }),
}));

import { ApiError } from "@/lib/api";
import { ExportWizard } from "./ExportWizard";

const AGENT = {
  id: "ag1",
  name: "Security Reviewer",
  description: "",
  provider: "openrouter",
  model: "deepseek/deepseek-v4-flash",
  system_prompt: "x",
  output_schema: null,
  strategy: "single-pass",
  ci_fail_on: "warning",
  repo_intel: true,
  enabled: true,
  version: 1,
} as Agent;

const WORKFLOW = ".github/workflows/devdigest-review.yml";
const PREVIEW: CiPreview = {
  agent_slug: "security-reviewer",
  fail_on: "warning",
  workflow_version: 1,
  secrets: [
    { name: "OPENROUTER_API_KEY", status: "not_set" },
    { name: "GITHUB_TOKEN", status: "auto" },
  ],
  files: [
    { path: ".devdigest/agents/security-reviewer.yaml", contents: "name: Security Reviewer", editable: true },
    { path: ".devdigest/memory.jsonl", contents: '{"learning":"x"}', editable: false },
    { path: ".devdigest/runner/index.js", contents: "", editable: false, bundled: true, size_bytes: 3 * 1024 },
    { path: ".devdigest/runner/package.json", contents: '{"type":"module"}', editable: false },
    { path: WORKFLOW, contents: "name: devdigest-review", editable: true },
  ],
};

function routePosts(overrides: Record<string, () => unknown> = {}) {
  h.post.mockImplementation(async (path: string) => {
    const hit = Object.entries(overrides).find(([suffix]) => path.endsWith(suffix));
    if (hit) return hit[1]();
    if (path.endsWith("/ci/preview")) return PREVIEW;
    if (path.endsWith("/export-ci")) return { installation: {}, files: [], pr_url: "https://github.com/acme/api/pull/9" };
    throw new Error(`unexpected POST ${path}`);
  });
}

// Matches the footer button by its trailing word so flow tests are independent of the label key
// (the exact label has its own test).
const INSTALL_BTN = /install$/i;

const callsTo =(suffix: string) => h.post.mock.calls.filter(([p]) => String(p).endsWith(suffix));

async function toPreview(user: ReturnType<typeof renderWithProviders>["user"], repo = "acme/api") {
  await user.type(screen.getByRole("combobox"), repo);
  await user.click(screen.getByRole("button", { name: "Continue" }));
  await screen.findByRole("button", { name: new RegExp(WORKFLOW.replace(/\./g, "\\.")) });
}

beforeEach(() => {
  vi.clearAllMocks();
  routePosts();
});

describe("ExportWizard", () => {
  it("shows the title, subtitle and steps; only GitHub Actions is selectable; Continue needs owner/name (AC-17..20)", async () => {
    const { user } = renderWithProviders(<ExportWizard agent={AGENT} onClose={vi.fn()} />);
    expect(screen.getByText("Export to CI")).toBeInTheDocument();
    expect(screen.getByText("Run Security Reviewer automatically on pull requests")).toBeInTheDocument();
    for (const step of ["Target", "Preview", "Configure", "Install"]) expect(screen.getByText(step)).toBeInTheDocument();

    expect(screen.getByText("GitHub Actions")).toBeInTheDocument();
    expect(screen.getAllByText("recommended")).toHaveLength(1);
    expect(screen.getAllByText("coming soon")).toHaveLength(3);
    for (const name of ["CircleCI", "Jenkins", "Generic CLI"]) {
      expect(screen.getByText(name).closest("[aria-disabled]")).toHaveAttribute("aria-disabled", "true");
    }

    const continueBtn = screen.getByRole("button", { name: "Continue" });
    const input = screen.getByRole("combobox");
    expect(continueBtn).toBeDisabled();
    await user.type(input, "acme/api/extra");
    expect(continueBtn).toBeDisabled();
    expect(screen.getByRole("alert")).toHaveTextContent(/owner\/name/);
    await user.clear(input);
    await user.type(input, "acme/api");
    expect(continueBtn).toBeEnabled();
    // the imported repo is offered as a suggestion
    expect(document.querySelector("datalist option")).toHaveAttribute("value", "acme/api");
  });

  it("walks Target to Install, keeps a workflow edit across Back, and opens the PR with the edit (AC-21, 23-25, 38, 39, 44)", async () => {
    const { user } = renderWithProviders(<ExportWizard agent={AGENT} onClose={vi.fn()} />);
    await toPreview(user);

    // the preview request carries the chosen defaults; the workflow is shown first
    expect(callsTo("/agents/ag1/ci/preview")).toHaveLength(1);
    expect(callsTo("/ci/preview")[0]![1]).toMatchObject({
      repo: "acme/api",
      post_as: "github_review",
      triggers: ["opened", "synchronize"],
    });
    const editor = screen.getByRole("textbox", { name: `Contents of ${WORKFLOW}` });
    expect(editor).toHaveValue("name: devdigest-review");
    expect(screen.getByText("editable")).toBeInTheDocument();

    await user.type(editor, "-edited");
    expect(screen.getByText("edited")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Continue" }));
    // workflow edited: trigger and post-as controls are locked with a note
    expect(screen.getByText(/shipped as written/)).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: /pull_request:opened/ })).toBeDisabled();
    expect(screen.getByRole("radio", { name: /PR comment/ })).toBeDisabled();

    // Back keeps the edit and does not regenerate
    await user.click(screen.getByRole("button", { name: "Back" }));
    expect(screen.getByRole("textbox", { name: `Contents of ${WORKFLOW}` })).toHaveValue(
      "name: devdigest-review-edited",
    );
    expect(callsTo("/ci/preview")).toHaveLength(1);

    await user.click(screen.getByRole("button", { name: "Continue" }));
    await user.click(screen.getByRole("button", { name: "Continue" }));
    expect(screen.getByText(/titled “Add DevDigest CI review” with the 5 generated files/)).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: /Open a PR with these files/ })).toBeChecked();

    await user.click(screen.getByRole("button", { name: INSTALL_BTN }));
    const link = await screen.findByRole("link", { name: "View pull request" });
    expect(link).toHaveAttribute("href", "https://github.com/acme/api/pull/9");
    expect(callsTo("/export-ci")).toHaveLength(1);
    expect(callsTo("/export-ci")[0]![1]).toMatchObject({
      action: "open_pr",
      repo: "acme/api",
      files: [{ path: WORKFLOW, contents: "name: devdigest-review-edited" }],
    });
    expect(callsTo("/ci/zip")).toHaveLength(0);
  });

  it("labels the final footer button \"Install\" (AC-39/47)", async () => {
    const { user } = renderWithProviders(<ExportWizard agent={AGENT} onClose={vi.fn()} />);
    await toPreview(user);
    await user.click(screen.getByRole("button", { name: "Continue" }));
    await user.click(screen.getByRole("button", { name: "Continue" }));
    expect(screen.getByRole("button", { name: "Install" })).toBeEnabled();
  });

  it("Reset restores a file's generated contents (AC-28) and an unedited workflow ships no files", async () => {
    const { user } = renderWithProviders(<ExportWizard agent={AGENT} onClose={vi.fn()} />);
    await toPreview(user);
    await user.type(screen.getByRole("textbox", { name: `Contents of ${WORKFLOW}` }), "x");
    await user.click(screen.getByRole("button", { name: "Reset" }));
    expect(screen.getByRole("textbox", { name: `Contents of ${WORKFLOW}` })).toHaveValue("name: devdigest-review");
    expect(screen.queryByRole("button", { name: "Reset" })).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Continue" }));
    await user.click(screen.getByRole("button", { name: "Continue" }));
    await user.click(screen.getByRole("button", { name: INSTALL_BTN }));
    await screen.findByRole("link", { name: "View pull request" });
    expect(callsTo("/export-ci")[0]![1]).not.toHaveProperty("files");
  });

  it("Preview lists the files, marks read-only/bundled ones and keeps Continue disabled while generating (AC-23, 26, 27, 29)", async () => {
    let release!: (p: CiPreview) => void;
    routePosts({ "/ci/preview": () => new Promise<CiPreview>((r) => (release = r)) });
    const { user } = renderWithProviders(<ExportWizard agent={AGENT} onClose={vi.fn()} />);
    await user.type(screen.getByRole("combobox"), "acme/api");
    await user.click(screen.getByRole("button", { name: "Continue" }));
    expect(screen.getByLabelText("Generating files…")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled();

    release(PREVIEW);
    await screen.findByRole("button", { name: /memory\.jsonl/ });
    expect(screen.getByRole("button", { name: "Continue" })).toBeEnabled();
    const listed = screen.getAllByRole("button", { pressed: false }).concat(screen.getAllByRole("button", { pressed: true }));
    expect(listed.map((b) => b.textContent).filter((t) => t?.startsWith("."))).toEqual(
      expect.arrayContaining(PREVIEW.files.map((f) => f.path)),
    );

    await user.click(screen.getByRole("button", { name: /memory\.jsonl/ }));
    expect(screen.getByText("read-only")).toBeInTheDocument();
    expect(screen.getByText(/does not read this file/)).toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: /Contents of/ })).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /runner\/index\.js/ }));
    expect(screen.getByText("bundled, 3 KB")).toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: /Contents of/ })).not.toBeInTheDocument();
  });

  it("shows the server's error with a retry when generation fails (AC-29, 30)", async () => {
    routePosts({
      "/ci/preview": () => {
        throw new ApiError("Runner bundle missing: run pnpm build in agent-runner", 500);
      },
    });
    const { user } = renderWithProviders(<ExportWizard agent={AGENT} onClose={vi.fn()} />);
    await user.type(screen.getByRole("combobox"), "acme/api");
    await user.click(screen.getByRole("button", { name: "Continue" }));
    expect(await screen.findByText(/run pnpm build in agent-runner/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled();

    routePosts();
    await user.click(screen.getByRole("button", { name: /retry/i }));
    expect(await screen.findByRole("button", { name: /devdigest-review\.yml/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Continue" })).toBeEnabled();
  });

  it("Configure: default triggers, secret statuses with the gh hint, no secret input, post-as, fail-on note (AC-31-37)", async () => {
    const { user } = renderWithProviders(<ExportWizard agent={AGENT} onClose={vi.fn()} />);
    await toPreview(user);
    await user.click(screen.getByRole("button", { name: "Continue" }));

    expect(screen.getByRole("checkbox", { name: /pull_request:opened/ })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: /pull_request:synchronize/ })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: /pull_request:reopened/ })).not.toBeChecked();

    expect(screen.getByText("OPENROUTER_API_KEY")).toBeInTheDocument();
    expect(screen.getByText("not set")).toBeInTheDocument();
    expect(screen.getByText("GITHUB_TOKEN")).toBeInTheDocument();
    // AC-33: GITHUB_TOKEN is provided by Actions, so its badge reads "ready"
    expect(screen.getByText("ready")).toBeInTheDocument();
    expect(screen.getByText("gh secret set OPENROUTER_API_KEY --repo acme/api")).toBeInTheDocument();
    expect(screen.getByText(/Actions secrets/)).toBeInTheDocument();

    // no input accepts a secret value (AC-35)
    expect(document.querySelector('input[type="password"]')).toBeNull();
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();

    expect(screen.getByRole("radio", { name: /GitHub review/ })).toBeChecked();
    expect(screen.getByRole("radio", { name: /PR comment/ })).toBeEnabled();
    expect(screen.getByRole("radio", { name: /None \(exit code only\)/ })).toBeEnabled();
    // the note is rich text (bold parts), so match the whole element's text content
    const failOnNote = screen.getByText(
      (_content, el) =>
        el?.tagName === "SPAN" &&
        /Fail CI on: warning — make devdigest-review a required status check/.test(el.textContent ?? ""),
    );
    expect(failOnNote).toBeInTheDocument();

    // Continue needs at least one trigger
    await user.click(screen.getByRole("checkbox", { name: /pull_request:opened/ }));
    expect(screen.getByRole("button", { name: "Continue" })).toBeEnabled();
    await user.click(screen.getByRole("checkbox", { name: /pull_request:synchronize/ }));
    expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled();
    await user.click(screen.getByRole("checkbox", { name: /pull_request:reopened/ }));
    expect(screen.getByRole("button", { name: "Continue" })).toBeEnabled();
  });

  it("changed Configure choices are sent with the install, and regenerate the preview on return (AC-21)", async () => {
    const { user } = renderWithProviders(<ExportWizard agent={AGENT} onClose={vi.fn()} />);
    await toPreview(user);
    await user.click(screen.getByRole("button", { name: "Continue" }));
    await user.click(screen.getByRole("checkbox", { name: /pull_request:reopened/ }));
    await user.click(screen.getByRole("radio", { name: /PR comment/ }));
    await user.click(screen.getByRole("button", { name: "Back" }));
    await user.click(screen.getByRole("button", { name: "Continue" }));
    await waitFor(() => expect(callsTo("/ci/preview")).toHaveLength(2));
    expect(callsTo("/ci/preview")[1]![1]).toMatchObject({
      post_as: "pr_comment",
      triggers: ["opened", "synchronize", "reopened"],
    });
  });

  it("downloads the zip with the repo-named file (AC-45)", async () => {
    const blob = new Blob(["zip"]);
    h.blob.mockResolvedValue(blob);
    const { user } = renderWithProviders(<ExportWizard agent={AGENT} onClose={vi.fn()} />);
    await toPreview(user, "acme/payments-api");
    await user.click(screen.getByRole("button", { name: "Continue" }));
    await user.click(screen.getByRole("button", { name: "Continue" }));
    await user.click(screen.getByRole("radio", { name: /Copy files as a zip/ }));
    await user.click(screen.getByRole("button", { name: INSTALL_BTN }));

    expect(await screen.findByText("Zip downloaded")).toBeInTheDocument();
    expect(h.download).toHaveBeenCalledWith(blob, "devdigest-ci-payments-api.zip");
    expect(h.blob).toHaveBeenCalledWith(
      "/agents/ag1/ci/zip",
      expect.objectContaining({ method: "POST", body: expect.stringContaining('"action":"files"') }),
    );
    expect(callsTo("/export-ci")).toHaveLength(0);
  });

  it("disables Install while the request runs and shows the server's error afterwards (AC-47, 48)", async () => {
    let fail!: (e: Error) => void;
    routePosts({ "/export-ci": () => new Promise((_, rej) => (fail = rej)) });
    const { user } = renderWithProviders(<ExportWizard agent={AGENT} onClose={vi.fn()} />);
    await toPreview(user);
    await user.click(screen.getByRole("button", { name: "Continue" }));
    await user.click(screen.getByRole("button", { name: "Continue" }));
    await user.click(screen.getByRole("button", { name: INSTALL_BTN }));

    expect(await screen.findByRole("button", { name: "Installing…" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Back" })).toBeDisabled();

    fail(new ApiError("The token needs permission to write workflow files", 403));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("The token needs permission to write workflow files");
    expect(screen.getByRole("button", { name: INSTALL_BTN })).toBeEnabled();
    expect(screen.queryByRole("link", { name: "View pull request" })).not.toBeInTheDocument();
  });

  it("does not render an unsafe pull request URL as a link (AC-104)", async () => {
    routePosts({ "/export-ci": () => ({ installation: {}, files: [], pr_url: "javascript:alert(1)" }) });
    const { user } = renderWithProviders(<ExportWizard agent={AGENT} onClose={vi.fn()} />);
    await toPreview(user);
    await user.click(screen.getByRole("button", { name: "Continue" }));
    await user.click(screen.getByRole("button", { name: "Continue" }));
    await user.click(screen.getByRole("button", { name: INSTALL_BTN }));
    expect(await screen.findByText("Pull request ready")).toBeInTheDocument();
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });

  it("closing discards the wizard without calling the API (AC-22)", async () => {
    const onClose = vi.fn();
    const { user } = renderWithProviders(<ExportWizard agent={AGENT} onClose={onClose} />);
    await user.type(screen.getByRole("combobox"), "acme/api");
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Close" }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(h.post).not.toHaveBeenCalled();
    expect(h.blob).not.toHaveBeenCalled();
  });
});
