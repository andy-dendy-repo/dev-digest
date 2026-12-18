import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, within } from "@testing-library/react";
import { renderWithProviders } from "@/test/render";

const h = vi.hoisted(() => ({
  push: vi.fn(),
  refetch: vi.fn(),
  mutateAsync: vi.fn(),
  search: "",
  runs: { data: [] as unknown[], isPending: false, isError: false, isSuccess: true },
  pulls: { data: [] as unknown[], isPending: false, isError: false, refetch: vi.fn() },
  agents: { data: [] as unknown[], isPending: false, isError: false, refetch: vi.fn() },
  estimates: [] as unknown[],
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: h.push, replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(h.search),
}));
vi.mock("@/components/app-shell", () => ({
  AppShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock("@/lib/repo-context", () => ({ useActiveRepo: () => ({ repoId: "r1" }) }));
vi.mock("@/lib/hooks/multi-agent", () => ({
  useMultiAgentRuns: () => ({ ...h.runs, refetch: h.refetch }),
  useRunEstimates: () => ({ data: h.estimates }),
}));
vi.mock("@/lib/hooks/pulls", () => ({ usePulls: () => h.pulls }));
vi.mock("@/lib/hooks/agents", () => ({ useAgents: () => h.agents }));
vi.mock("@/lib/hooks/reviews", () => ({
  useRunReview: () => ({ mutateAsync: h.mutateAsync, isPending: false }),
}));

import { MultiAgentReviewView } from "./MultiAgentReviewView";

const run = (over: Record<string, unknown> = {}) => ({
  id: "m1",
  pr_id: "p1",
  pr_number: 485,
  pr_title: "Cache tenant limits",
  repo_id: "r1",
  ran_at: "2026-12-10T10:00:00Z",
  agent_count: 3,
  failed_count: 0,
  status: "done",
  total_duration_ms: 42_000,
  total_cost_usd: 0.12,
  ...over,
});

beforeEach(() => {
  vi.clearAllMocks();
  h.search = "";
  h.runs = { data: [run()], isPending: false, isError: false, isSuccess: true };
  h.pulls = {
    data: [
      { id: "p1", number: 485, title: "Cache tenant limits" },
      { id: "p2", number: 486, title: "Other" },
    ],
    isPending: false,
    isError: false,
    refetch: vi.fn(),
  };
  h.agents = {
    data: [
      { id: "a1", name: "General", description: "Generalist" },
      { id: "a2", name: "Performance" },
      { id: "a3", name: "Security" },
    ],
    isPending: false,
    isError: false,
    refetch: vi.fn(),
  };
  h.estimates = [
    { agent_id: "a1", runs: 2, avg_duration_ms: 10_000, avg_cost_usd: 0.01 },
    { agent_id: "a2", runs: 2, avg_duration_ms: 30_000, avg_cost_usd: 0.02 },
  ];
});

describe("MultiAgentReviewView", () => {
  it("lists recent runs as links to their results; New run opens the Configure form (AC-52, AC-63, AC-64)", async () => {
    h.runs.data = [run(), run({ id: "m2", pr_number: 470, pr_title: "Fix", status: "running", total_duration_ms: null, total_cost_usd: null }), run({ id: "m3", pr_number: 460, pr_title: "Old", failed_count: 1 })];
    const { user } = renderWithProviders(<MultiAgentReviewView />);

    const section = screen.getByRole("region", { name: "Recent multi-agent runs" });
    const links = within(section).getAllByRole("link");
    expect(links.map((l) => l.getAttribute("href"))).toEqual([
      "/multi-agent-review/m1",
      "/multi-agent-review/m2",
      "/multi-agent-review/m3",
    ]);
    expect(within(links[0]!).getByText("#485")).toBeInTheDocument();
    expect(within(links[0]!).getByText("3 agents")).toBeInTheDocument();
    expect(within(links[0]!).getByText("done")).toBeInTheDocument();
    expect(within(links[1]!).getByText("running")).toBeInTheDocument();
    expect(within(links[2]!).getByText("done · 1 failed")).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Run a Multi-Agent Review" })).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /New run/ }));
    expect(h.push).toHaveBeenCalledWith("/multi-agent-review?configure=1");
  });

  it("shows the Configure form when ?configure=1 is set or when there are no runs", () => {
    h.search = "configure=1";
    const { unmount } = renderWithProviders(<MultiAgentReviewView />);
    expect(screen.getByRole("heading", { level: 1, name: "Run a Multi-Agent Review" })).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Recent multi-agent runs" })).not.toBeInTheDocument();
    unmount();

    h.search = "";
    h.runs.data = [];
    renderWithProviders(<MultiAgentReviewView />);
    expect(screen.getByRole("heading", { level: 1, name: "Run a Multi-Agent Review" })).toBeInTheDocument();
  });

  it("pick a PR -> agent cards; run needs a PR and 2+ agents; Select all shows the estimate and starts the run (AC-54–59)", async () => {
    h.search = "configure=1";
    h.mutateAsync.mockResolvedValue({ runs: [], multi_agent_run_id: "m77" });
    const { user } = renderWithProviders(<MultiAgentReviewView />);

    expect(screen.getByText("Pick a pull request first")).toBeInTheDocument();
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Run multi-agent review/ })).toBeDisabled();

    await user.selectOptions(screen.getByRole("combobox", { name: "Pull request" }), "p1");
    expect(screen.queryByText("Pick a pull request first")).not.toBeInTheDocument();
    const cards = screen.getAllByRole("checkbox");
    expect(cards).toHaveLength(3);
    cards.forEach((c) => expect(c).not.toBeChecked());
    expect(screen.getByRole("button", { name: "Run multi-agent review (0)" })).toBeDisabled();

    // one agent is not enough
    await user.click(screen.getByRole("checkbox", { name: "General" }));
    expect(screen.getByRole("checkbox", { name: "General" })).toBeChecked();
    expect(screen.getByRole("button", { name: "Run multi-agent review (1)" })).toBeDisabled();

    await user.click(screen.getByRole("button", { name: "Select all" }));
    screen.getAllByRole("checkbox").forEach((c) => expect(c).toBeChecked());
    const runBtn = screen.getByRole("button", { name: "Run multi-agent review (3)" });
    expect(runBtn).toBeEnabled();
    // longest of the known times (30s) and summed known costs ($0.03), in parallel
    expect(screen.getByText(/^≈ .*30.* · .* · parallel$/)).toBeInTheDocument();

    await user.click(runBtn);
    expect(h.mutateAsync).toHaveBeenCalledWith({ prId: "p1", agentIds: ["a1", "a2", "a3"] });
    expect(h.push).toHaveBeenCalledWith("/multi-agent-review/m77");
  });

  it("checked agent cards get their palette border, unchecked keep the default (AC-62)", async () => {
    h.search = "configure=1&pr=p1";
    const { user } = renderWithProviders(<MultiAgentReviewView />);
    const card = (name: string) => screen.getByRole("checkbox", { name }).parentElement!.parentElement!.parentElement!;

    expect(card("Performance").style.borderColor).toBe("var(--border)");
    await user.click(screen.getByRole("checkbox", { name: "Performance" }));
    // palette is picked by list position: General=crit, Performance=warn, Security=accent
    expect(card("Performance").style.borderColor).toBe("var(--warn)");
    expect(card("General").style.borderColor).toBe("var(--border)");
    await user.click(screen.getByRole("checkbox", { name: "Security" }));
    expect(card("Security").style.borderColor).toBe("var(--accent)");
    await user.click(screen.getByRole("checkbox", { name: "Performance" }));
    expect(card("Performance").style.borderColor).toBe("var(--border)");
  });

  it("an agent card checkbox toggles from the keyboard with Space and Enter (AC-101)", async () => {
    h.search = "configure=1&pr=p1";
    const { user } = renderWithProviders(<MultiAgentReviewView />);
    const box = screen.getByRole("checkbox", { name: "General" });

    await user.tab();
    box.focus();
    expect(box).toHaveFocus();
    expect(box).toHaveAttribute("aria-checked", "false");
    await user.keyboard(" ");
    expect(box).toHaveAttribute("aria-checked", "true");
    await user.keyboard("{Enter}");
    expect(box).toHaveAttribute("aria-checked", "false");
    await user.keyboard("{Enter}");
    expect(box).toHaveAttribute("aria-checked", "true");
    expect(screen.getByRole("button", { name: "Run multi-agent review (1)" })).toBeDisabled();
  });

  it("pre-fills the PR and agents from the URL when the PR is in the active repo (AC-68)", () => {
    h.search = "configure=1&pr=p2&agents=a2,a3,missing";
    renderWithProviders(<MultiAgentReviewView />);
    expect(screen.getByRole("combobox", { name: "Pull request" })).toHaveValue("p2");
    expect(screen.getByRole("button", { name: "Run multi-agent review (2)" })).toBeEnabled();
  });

  it("ignores a pre-filled PR that is not in the active repo", () => {
    h.search = "configure=1&pr=foreign&agents=a2,a3";
    renderWithProviders(<MultiAgentReviewView />);
    expect(screen.getByRole("combobox", { name: "Pull request" })).toHaveValue("");
    expect(screen.getByText("Pick a pull request first")).toBeInTheDocument();
    // two agents are pre-checked from the URL, but without a PR the run cannot start
    expect(screen.getByRole("button", { name: "Run multi-agent review (2)" })).toBeDisabled();
  });

  it("shows empty states for no pull requests and for no agents (AC-60, AC-61)", () => {
    h.search = "configure=1";
    h.pulls.data = [];
    const { unmount } = renderWithProviders(<MultiAgentReviewView />);
    expect(screen.getByText("No pull requests in this repository")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Go to Pull Requests" })).toHaveAttribute("href", "/repos/r1/pulls");
    unmount();

    h.pulls.data = [{ id: "p1", number: 485, title: "Cache tenant limits" }];
    h.agents.data = [];
    h.search = "configure=1&pr=p1";
    renderWithProviders(<MultiAgentReviewView />);
    expect(screen.getByText("No agents yet")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Select all" })).not.toBeInTheDocument();
  });

  it("shows an error state with a working retry when the run list fails to load (AC-99)", async () => {
    h.runs = { data: [], isPending: false, isError: true, isSuccess: false };
    const { user } = renderWithProviders(<MultiAgentReviewView />);
    expect(screen.getByText("Could not load this run")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /retry/i }));
    expect(h.refetch).toHaveBeenCalledTimes(1);
  });

  it("shows skeletons, not the list, while the runs load (AC-97)", () => {
    h.runs = { data: [], isPending: true, isError: false, isSuccess: false };
    renderWithProviders(<MultiAgentReviewView />);
    expect(document.querySelector('[aria-busy="true"]')).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Recent multi-agent runs" })).not.toBeInTheDocument();
  });
});
