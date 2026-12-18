import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, within } from "@testing-library/react";
import type { Agent, AgentCiOverview, CiInstallation, CiRun, CiUpdateResult } from "@devdigest/shared";
import { renderWithProviders } from "@/test/render";
import { ApiError } from "@/lib/api";

const h = vi.hoisted(() => ({
  overview: { data: undefined, isLoading: false, isError: false, error: null } as {
    data?: unknown;
    isLoading: boolean;
    isError: boolean;
    error: unknown;
  },
  refetch: vi.fn(),
  updateAgent: vi.fn(),
  updateCi: vi.fn(),
  updateState: { isPending: false, isError: false, error: null, data: undefined } as {
    isPending: boolean;
    isError: boolean;
    error: unknown;
    data: unknown;
  },
}));

vi.mock("@/lib/hooks/ci", () => ({
  useAgentCi: () => ({ ...h.overview, refetch: h.refetch }),
  useUpdateCi: () => ({ mutate: h.updateCi, ...h.updateState }),
  // used by the wizard that the tab mounts
  useCiPreview: () => ({ mutate: vi.fn(), isPending: false, isError: false, error: null }),
  useExportCi: () => ({ mutate: vi.fn(), isPending: false, error: null }),
  useCiZip: () => ({ mutate: vi.fn(), isPending: false, error: null }),
}));
vi.mock("@/lib/hooks/agents", () => ({
  useUpdateAgent: () => ({ mutate: h.updateAgent, isPending: false }),
}));
vi.mock("@/lib/hooks/repos", () => ({ useRepos: () => ({ data: [] }) }));

import { CiTab } from "./CiTab";

const AGENT = {
  id: "ag1",
  name: "Security Reviewer",
  provider: "openrouter",
  model: "m",
  system_prompt: "x",
  output_schema: null,
  strategy: "single-pass",
  ci_fail_on: "critical",
  repo_intel: true,
  enabled: true,
  version: 1,
} as Agent;

const iso = (minutesAgo: number) => new Date(Date.now() - minutesAgo * 60_000).toISOString();

function inst(o: Partial<CiInstallation> & { id: string; repo: string }): CiInstallation {
  return {
    agent_id: "ag1",
    target_type: "gha",
    installed_at: iso(120),
    workflow_version: 1,
    pr_url: null,
    last_run: null,
    ...o,
  };
}

function run(o: Partial<CiRun> & { id: string }): CiRun {
  return {
    ci_installation_id: "i1",
    pr_number: 7,
    ran_at: iso(5),
    status: "succeeded",
    findings_count: 3,
    cost_usd: 0.01,
    github_url: "https://github.com/acme/api/actions/runs/1",
    source: "ci",
    repo: "acme/api",
    verdict: "changes_requested",
    critical: 1,
    warning: 1,
    suggestion: 1,
    pr_url: "https://github.com/acme/api/pull/7",
    ...o,
  };
}

function overview(o: Partial<AgentCiOverview> = {}) {
  const installations = o.installations ?? [];
  h.overview = {
    data: { installations, runs: [], active_repos: installations.length, ...o },
    isLoading: false,
    isError: false,
    error: null,
  };
}

const renderTab = () => renderWithProviders(<CiTab agent={AGENT} />);

beforeEach(() => {
  vi.clearAllMocks();
  h.updateState = { isPending: false, isError: false, error: null, data: undefined };
  overview();
});

describe("CiTab", () => {
  it("lists installations with badge, status, PR link and recent runs (AC-1, 3, 4, 5, 14)", () => {
    overview({
      installations: [
        inst({
          id: "i1",
          repo: "acme/api",
          workflow_version: 2,
          pr_url: "https://github.com/acme/api/pull/7",
          last_run: { verdict: "passed", ran_at: iso(5) },
        }),
        inst({ id: "i2", repo: "acme/web", pr_url: "javascript:alert(1)" }),
      ],
      runs: [run({ id: "r1" }), run({ id: "r2", repo: "acme/web", pr_number: 9, verdict: "failed", github_url: "http://evil.example/x" })],
    });
    renderTab();

    expect(screen.getByRole("heading", { name: "CI deployment" })).toBeInTheDocument();
    expect(screen.getByText("Active in 2 repos")).toBeInTheDocument();

    const rows = screen.getAllByText("GitHub Actions");
    expect(rows).toHaveLength(2);
    const row1 = rows[0]!.closest("div")!.parentElement!;
    expect(within(row1).getByText("acme/api")).toBeInTheDocument();
    expect(within(row1).getByText("v2")).toBeInTheDocument();
    expect(within(row1).getByText("Passed")).toBeInTheDocument();
    expect(within(row1).getByText("5 minutes ago")).toBeInTheDocument();
    expect(within(row1).getByRole("link", { name: "View pull request" })).toHaveAttribute(
      "href",
      "https://github.com/acme/api/pull/7",
    );

    // the installation without a run says so; a non-GitHub PR URL is never a link
    expect(screen.getByText("No runs yet")).toBeInTheDocument();
    expect(screen.getAllByRole("link", { name: "View pull request" })).toHaveLength(1);

    // recent runs: counts, verdict, job link only when safe
    const recent = screen.getByRole("heading", { name: "Recent runs" }).closest("section")!;
    expect(within(recent).getAllByText("1 critical · 1 warning · 1 suggestion")).toHaveLength(2);
    expect(within(recent).getByText("Changes requested")).toBeInTheDocument();
    expect(within(recent).getByText("Failed")).toBeInTheDocument();
    expect(within(recent).getByRole("link", { name: "#7" })).toHaveAttribute("href", "https://github.com/acme/api/pull/7");
    expect(within(recent).getAllByRole("link", { name: "View job" })).toHaveLength(1);
  });

  it("shows at most the 10 newest runs, newest first (AC-14)", () => {
    const runs = Array.from({ length: 12 }, (_, i) => run({ id: `r${i}`, pr_number: 100 + i, ran_at: iso(i + 1) }));
    overview({ installations: [inst({ id: "i1", repo: "acme/api" })], runs: [...runs].reverse() });
    renderTab();
    const recent = screen.getByRole("heading", { name: "Recent runs" }).closest("section")!;
    const prs = within(recent).getAllByRole("link", { name: /^#\d+$/ }).map((a) => a.textContent);
    expect(prs).toEqual(Array.from({ length: 10 }, (_, i) => `#${100 + i}`));
  });

  it("shows an empty state with Add to CI that opens the wizard; Update is disabled (AC-6, 7, 13)", async () => {
    const { user } = renderTab();
    expect(screen.getByText("Not deployed to CI yet")).toBeInTheDocument();
    expect(screen.queryByText(/Active in/)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Update CI config" })).toBeDisabled();
    expect(screen.getByText("No CI runs yet for this agent.")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Add to CI" }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText("Export to CI")).toBeInTheDocument();
    // opens at the Target step
    expect(within(dialog).getAllByText("coming soon")).toHaveLength(3);
  });

  it("opens the wizard from Add to CI and from the dashed Add repository row (AC-6)", async () => {
    overview({ installations: [inst({ id: "i1", repo: "acme/api" })] });
    const { user } = renderTab();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Add to CI" }));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Add repository" }));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("shows skeleton rows while loading (AC-15)", () => {
    h.overview = { data: undefined, isLoading: true, isError: false, error: null };
    const { container } = renderTab();
    expect(container.querySelector('[aria-busy="true"]')).not.toBeNull();
    expect(screen.queryByText("Not deployed to CI yet")).not.toBeInTheDocument();
  });

  it("shows an error state with retry (AC-16)", async () => {
    h.overview = { data: undefined, isLoading: false, isError: true, error: new ApiError("Agent not found", 404) };
    const { user } = renderTab();
    expect(screen.getByText("Couldn’t load CI deployment")).toBeInTheDocument();
    expect(screen.getByText("Agent not found")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /retry/i }));
    expect(h.refetch).toHaveBeenCalledTimes(1);
  });

  it("saves Fail CI on through the agent update and carries a hint (AC-8, 9, 10)", async () => {
    const { user } = renderTab();
    const select = screen.getByRole("combobox");
    expect(select).toHaveValue("critical");
    expect(within(select).getAllByRole("option").map((o) => (o as HTMLOptionElement).value)).toEqual([
      "never",
      "critical",
      "warning",
      "any",
    ]);
    expect(screen.getByText(/only after “Update CI config”/)).toBeInTheDocument();

    await user.selectOptions(select, "any");
    expect(h.updateAgent).toHaveBeenCalledTimes(1);
    expect(h.updateAgent).toHaveBeenCalledWith({ id: "ag1", patch: { ci_fail_on: "any" } });
  });

  it("Update CI config re-exports and reports each repository (AC-11, 12)", async () => {
    overview({ installations: [inst({ id: "i1", repo: "acme/api" }), inst({ id: "i2", repo: "acme/web" })] });
    const { user, rerender } = renderTab();
    const button = screen.getByRole("button", { name: "Update CI config" });
    expect(button).toBeEnabled();
    await user.click(button);
    expect(h.updateCi).toHaveBeenCalledWith("ag1");

    const result: CiUpdateResult = [
      { repo: "acme/api", pr_url: "https://github.com/acme/api/pull/8", error: null },
      { repo: "acme/web", pr_url: null, error: "Token lacks workflow permission" },
    ];
    h.updateState = { isPending: false, isError: false, error: null, data: result };
    rerender(<CiTab agent={AGENT} />);

    const results = screen.getByRole("region", { name: "Update CI config results" });
    expect(within(results).getByRole("link", { name: "Pull request ready" })).toHaveAttribute(
      "href",
      "https://github.com/acme/api/pull/8",
    );
    expect(within(results).getByText("Token lacks workflow permission")).toBeInTheDocument();
    expect(within(results).getAllByRole("link")).toHaveLength(1);
  });

  it("disables Update while an update runs (AC-13) and shows a failed update", () => {
    overview({ installations: [inst({ id: "i1", repo: "acme/api" })] });
    h.updateState = { isPending: true, isError: false, error: null, data: undefined };
    const { rerender } = renderTab();
    expect(screen.getByRole("button", { name: "Updating…" })).toBeDisabled();

    h.updateState = { isPending: false, isError: true, error: new ApiError("GitHub is down", 502), data: undefined };
    rerender(<CiTab agent={AGENT} />);
    expect(screen.getByRole("alert")).toHaveTextContent("GitHub is down");
    expect(screen.getByRole("button", { name: "Update CI config" })).toBeEnabled();
  });
});
