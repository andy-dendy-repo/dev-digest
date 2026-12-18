import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, within } from "@testing-library/react";
import type { CiRefreshResult, CiRun } from "@devdigest/shared";
import { renderWithProviders } from "@/test/render";
import { ApiError } from "@/lib/api";

type Query = { data?: CiRun[]; isLoading: boolean; isError: boolean; error: unknown };
type Mutation = { isPending: boolean; isError: boolean; error: unknown; data?: CiRefreshResult };

const h = vi.hoisted(() => ({
  runs: { data: [], isLoading: false, isError: false, error: null } as Query,
  refetch: vi.fn(),
  refresh: vi.fn(),
  refreshState: { isPending: false, isError: false, error: null, data: undefined } as Mutation,
}));

vi.mock("@/components/app-shell", () => ({
  AppShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock("@/lib/hooks/ci", () => ({
  useCiRuns: () => ({ ...h.runs, refetch: h.refetch }),
  useRefreshCiRuns: () => ({ mutate: h.refresh, ...h.refreshState }),
}));

import { CiRunsView } from "./CiRunsView";

function run(o: Partial<CiRun> & { id: string }): CiRun {
  return {
    ci_installation_id: "i1",
    pr_number: 7,
    ran_at: new Date(Date.now() - 5 * 60_000).toISOString(),
    status: "succeeded",
    findings_count: 6,
    cost_usd: 0.0123,
    github_url: "https://github.com/acme/api/actions/runs/1",
    source: "ci",
    agent: "Security Reviewer",
    repo: "acme/api",
    verdict: "changes_requested",
    critical: 3,
    warning: 2,
    suggestion: 1,
    duration_ms: 42_000,
    pr_url: "https://github.com/acme/api/pull/7",
    ...o,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  h.runs = { data: [], isLoading: false, isError: false, error: null };
  h.refreshState = { isPending: false, isError: false, error: null, data: undefined };
});

describe("CiRunsView", () => {
  it("lists runs with columns, verdict, findings, links and unknown values as a dash (AC-97, 103, 104)", () => {
    h.runs.data = [
      run({ id: "r1" }),
      run({
        id: "r2",
        repo: "acme/web",
        pr_number: 9,
        agent: null,
        verdict: "failed",
        critical: null,
        warning: null,
        suggestion: null,
        cost_usd: null,
        duration_ms: null,
        pr_url: "javascript:alert(1)",
        github_url: "http://evil.example/run",
      }),
    ];
    renderWithProviders(<CiRunsView />);

    expect(screen.getByRole("heading", { name: "CI Runs" })).toBeInTheDocument();
    for (const col of ["Repository", "PR", "Agent", "Verdict", "Findings", "Cost", "Duration", "Ran at", "Job"]) {
      expect(screen.getByText(col)).toBeInTheDocument();
    }

    const first = screen.getByText("acme/api").parentElement!;
    expect(within(first).getByRole("link", { name: "#7" })).toHaveAttribute("href", "https://github.com/acme/api/pull/7");
    expect(within(first).getByText("Security Reviewer")).toBeInTheDocument();
    expect(within(first).getByText("Changes requested")).toBeInTheDocument();
    expect(within(first).getByText("3 / 2 / 1")).toBeInTheDocument();
    expect(within(first).getByText("$0.012")).toBeInTheDocument();
    expect(within(first).getByText("42.0s")).toBeInTheDocument();
    expect(within(first).getByText("5 minutes ago")).toBeInTheDocument();
    const job = within(first).getByRole("link", { name: "View job" });
    expect(job).toHaveAttribute("href", "https://github.com/acme/api/actions/runs/1");
    expect(job).toHaveAttribute("target", "_blank");
    expect(job).toHaveAttribute("rel", expect.stringContaining("noopener"));

    const second = screen.getByText("acme/web").parentElement!;
    expect(within(second).getByText("deleted agent")).toBeInTheDocument();
    expect(within(second).getByText("Failed")).toBeInTheDocument();
    expect(within(second).getByText("#9")).toBeInTheDocument();
    // findings, cost and duration unknown -> three dashes
    expect(within(second).getAllByText("—").length).toBeGreaterThanOrEqual(3);
    // unsafe URLs never become links
    expect(within(second).queryByRole("link")).not.toBeInTheDocument();
  });

  it("shows the empty state, a skeleton while loading, and an error with retry (AC-101, 102)", async () => {
    const { user, rerender } = renderWithProviders(<CiRunsView />);
    expect(screen.getByText("No CI runs yet")).toBeInTheDocument();
    expect(screen.getByText(/Export an agent to CI/)).toBeInTheDocument();

    h.runs = { data: undefined, isLoading: true, isError: false, error: null };
    rerender(<CiRunsView />);
    expect(screen.queryByText("No CI runs yet")).not.toBeInTheDocument();

    h.runs = { data: undefined, isLoading: false, isError: true, error: new ApiError("Database down", 500) };
    rerender(<CiRunsView />);
    expect(screen.getByText("Couldn’t load CI runs")).toBeInTheDocument();
    expect(screen.getByText("Database down")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /retry/i }));
    expect(h.refetch).toHaveBeenCalledTimes(1);
  });

  it("refreshes, disabling the button while pending (AC-98, 100)", async () => {
    const { user, rerender } = renderWithProviders(<CiRunsView />);
    await user.click(screen.getByRole("button", { name: "Refresh" }));
    expect(h.refresh).toHaveBeenCalledTimes(1);

    h.refreshState = { ...h.refreshState, isPending: true };
    rerender(<CiRunsView />);
    expect(screen.getByRole("button", { name: "Refreshing…" })).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Refresh" })).not.toBeInTheDocument();
  });

  it("summarises a refresh with counts and readable rejection reasons (AC-99)", () => {
    h.refreshState = {
      isPending: false,
      isError: false,
      error: null,
      data: {
        ingested: 2,
        known: 5,
        rejected: [
          { repo: "acme/api", github_run_id: 111, reason: "repository_mismatch" },
          { repo: "acme/web", github_run_id: 222, reason: "invalid_artifact" },
        ],
        failed: [{ repo: "acme/old", message: "Rate limited" }],
      },
    };
    renderWithProviders(<CiRunsView />);
    const summary = screen.getByRole("status", { name: "Refresh result" });
    expect(summary).toHaveAttribute("aria-live", "polite");
    expect(within(summary).getByText("2 ingested · 2 rejected")).toBeInTheDocument();
    expect(within(summary).getByText("acme/api · run 111 — the result belongs to a different repository")).toBeInTheDocument();
    expect(within(summary).getByText("acme/web · run 222 — the result artifact is invalid or missing")).toBeInTheDocument();
    expect(within(summary).getByText("acme/old — Rate limited")).toBeInTheDocument();
  });

  it("shows a refresh failure with a retry that refreshes again (AC-102)", async () => {
    h.refreshState = { isPending: false, isError: true, error: new ApiError("GitHub unreachable", 502), data: undefined };
    const { user } = renderWithProviders(<CiRunsView />);
    expect(screen.getByText("Couldn’t refresh CI runs")).toBeInTheDocument();
    expect(screen.getByText("GitHub unreachable")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /retry/i }));
    expect(h.refresh).toHaveBeenCalledTimes(1);
  });
});
