import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, within } from "@testing-library/react";
import { renderWithProviders } from "@/test/render";
import { column, finding, group, run, take } from "@/test/multi-agent-fixtures";
import { ApiError } from "@/lib/api";

const h = vi.hoisted(() => ({
  replace: vi.fn(),
  refetch: vi.fn(),
  action: vi.fn(),
  learn: vi.fn(),
  evalCase: vi.fn(),
  search: "",
  query: {} as Record<string, unknown>,
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: h.replace }),
  usePathname: () => "/multi-agent-review/m1",
  useSearchParams: () => new URLSearchParams(h.search),
}));
vi.mock("@/components/app-shell", () => ({
  AppShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock("@/components/run-trace-drawer", () => ({
  RunTraceDrawer: ({ runId }: { runId: string }) => <div role="dialog" aria-label={`trace ${runId}`} />,
}));
vi.mock("@/lib/hooks/multi-agent", () => ({
  useMultiAgentRun: () => ({ ...h.query, refetch: h.refetch }),
  useLearnFinding: () => ({ mutate: h.learn, isPending: false, variables: undefined }),
  useFindingEvalCase: () => ({ mutate: h.evalCase, isPending: false, variables: undefined }),
}));
vi.mock("@/lib/hooks/reviews", () => ({
  useFindingAction: () => ({ mutate: h.action, isPending: false }),
  useRunEvents: () => ({ events: [], running: false }),
}));

import { MultiAgentRunView } from "./MultiAgentRunView";

const ok = (data: unknown) => ({ data, isPending: false, isError: false, error: null });

const secFinding = finding({ id: "f-sec", severity: "CRITICAL", title: "SQL injection", file: "src/db.ts", start_line: 7, rationale: "Concatenated query." });
const lowFinding = finding({ id: "f-low", severity: "SUGGESTION", title: "Rename var", file: "src/a.ts", start_line: 2 });
const warnFinding = finding({ id: "f-warn", severity: "WARNING", title: "Slow loop", file: "src/a.ts", start_line: 5 });

const multiRun = () =>
  run({
    agent_count: 3,
    columns: [
      column({ run_id: "r1", agent_id: "a1", agent_name: "General", score: 80, findings: [lowFinding, secFinding, warnFinding] }),
      column({ run_id: "r2", agent_id: "a2", agent_name: "Performance", status: "failed", error: "provider exploded", findings: [] }),
      column({ run_id: "r3", agent_id: "a3", agent_name: "Security", status: "running", findings: [] }),
    ],
    groups: [group({ id: "g1", takes: [take({ run_id: "r1", agent_name: "General" })] })],
  });

beforeEach(() => {
  vi.clearAllMocks();
  h.search = "";
  h.query = ok(multiRun());
  h.learn.mockImplementation((_id: string, o: { onSuccess: () => void }) => o.onSuccess());
  h.evalCase.mockImplementation((_id: string, o: { onSuccess: () => void }) => o.onSuccess());
});

describe("MultiAgentRunView", () => {
  it("shows header, columns in order with sorted findings, failed and running states, and opens a trace (AC-66–80)", async () => {
    const { user } = renderWithProviders(<MultiAgentRunView runId="m1" />);

    expect(screen.getByRole("heading", { level: 1, name: "Multi-Agent Review" })).toBeInTheDocument();
    expect(screen.getByText("3 selected agents · parallel")).toBeInTheDocument();
    expect(screen.getByText("#485")).toBeInTheDocument();
    expect(screen.getByText(/3 agents · parallel · .* total · /)).toBeInTheDocument();
    const configure = screen.getByRole("link", { name: /Configure run/ });
    const href = new URL(configure.getAttribute("href")!, "http://x");
    expect(href.pathname).toBe("/multi-agent-review");
    expect(href.searchParams.get("pr")).toBe("p1");
    expect(href.searchParams.get("agents")).toBe("a1,a2,a3");

    const group_ = screen.getByRole("group", { name: "Results view" });
    expect(within(group_).getByRole("button", { name: "Columns" })).toHaveAttribute("aria-pressed", "true");
    expect(within(group_).getByRole("button", { name: "Tabs" })).toHaveAttribute("aria-pressed", "false");

    const list = screen.getByRole("list", { name: "Agent results" });
    const cols = within(list).getAllByRole("listitem");
    expect(cols.map((c) => c.getAttribute("aria-label"))).toEqual(["General", "Performance", "Security"]);

    // General: Critical first, then Warning, then Suggestion; file:line shown
    const titles = within(cols[0]!).getAllByText(/SQL injection|Slow loop|Rename var/).map((e) => e.textContent);
    expect(titles).toEqual(["SQL injection", "Slow loop", "Rename var"]);
    expect(within(cols[0]!).getByText("src/db.ts:7")).toBeInTheDocument();
    expect(within(cols[0]!).getByText("3 findings")).toBeInTheDocument();

    // Performance failed: status + error, no findings
    expect(within(cols[1]!).getByText("Failed")).toBeInTheDocument();
    expect(within(cols[1]!).getByText("provider exploded")).toBeInTheDocument();
    expect(within(cols[1]!).getByText("0 findings")).toBeInTheDocument();

    // Security running
    expect(within(cols[2]!).getByText(/^Running · /)).toBeInTheDocument();

    expect(screen.getByRole("heading", { name: "Where agents disagree" })).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    await user.click(within(cols[0]!).getByRole("button", { name: /View trace/ }));
    expect(h.replace).toHaveBeenCalledWith("/multi-agent-review/m1?trace=r1");
  });

  it("keeps the view and trace in the URL: Tabs chip sets ?view=tabs, ?trace opens that run's drawer (AC-69, AC-79)", async () => {
    const { user, unmount } = renderWithProviders(<MultiAgentRunView runId="m1" />);
    await user.click(screen.getByRole("button", { name: "Tabs" }));
    expect(h.replace).toHaveBeenCalledWith("/multi-agent-review/m1?view=tabs");
    unmount();

    h.search = "view=tabs&trace=r2";
    renderWithProviders(<MultiAgentRunView runId="m1" />);
    expect(screen.getByRole("button", { name: "Tabs" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("dialog", { name: "trace r2" })).toBeInTheDocument();
  });

  it("Tabs view: tab per agent, expand a finding, Accept refetches, Learn -> Learned, eval-case reason shown (AC-81–88, AC-40)", async () => {
    h.search = "view=tabs";
    h.evalCase.mockImplementation((_id: string, o: { onError: (e: unknown) => void }) =>
      o.onError(new ApiError("Agent gone", 422, "agent_missing")),
    );
    const { user } = renderWithProviders(<MultiAgentRunView runId="m1" />);

    const tabs = within(screen.getByRole("tablist", { name: "Agents" })).getAllByRole("tab");
    expect(tabs.map((t) => t.textContent)).toEqual(["General80", "Performance", "Security"]);
    expect(tabs[0]).toHaveAttribute("aria-selected", "true");
    expect(screen.queryByRole("list", { name: "Agent results" })).not.toBeInTheDocument();

    // finding cards are collapsed and sorted; expand the first (Critical)
    const headers = screen.getAllByRole("button", { expanded: false });
    const cardHeaders = headers.filter((b) => /SQL injection|Slow loop|Rename var/.test(b.textContent ?? ""));
    expect(cardHeaders.map((b) => /SQL injection|Slow loop|Rename var/.exec(b.textContent!)![0])).toEqual([
      "SQL injection",
      "Slow loop",
      "Rename var",
    ]);
    expect(screen.queryByText("Concatenated query.")).not.toBeInTheDocument();
    await user.click(cardHeaders[0]!);
    expect(screen.getByText("Concatenated query.")).toBeInTheDocument();

    // Accept goes through the finding action, then refetches the run
    h.action.mockImplementation((_v: unknown, o: { onSuccess: () => void }) => o.onSuccess());
    await user.click(screen.getByRole("button", { name: "Accept" }));
    expect(h.action).toHaveBeenCalledWith(
      { findingId: "f-sec", action: "accept", prId: "p1" },
      expect.objectContaining({ onSuccess: expect.any(Function) }),
    );
    expect(h.refetch).toHaveBeenCalledTimes(1);

    // Learn succeeds -> "Learned", disabled
    await user.click(screen.getByRole("button", { name: "Learn" }));
    expect(h.learn).toHaveBeenCalledWith("f-sec", expect.any(Object));
    expect(screen.getByRole("button", { name: "Learned" })).toBeDisabled();

    // eval-case fails with agent_missing -> reason shown, button stays enabled
    await user.click(screen.getByRole("button", { name: "Turn into eval case" }));
    expect(screen.getByRole("alert")).toHaveTextContent("The agent that wrote this finding was deleted.");
    expect(screen.getByRole("button", { name: "Turn into eval case" })).toBeEnabled();

    // failed and running tabs show their status instead of findings
    await user.click(tabs[1]!);
    expect(tabs[1]).toHaveAttribute("aria-selected", "true");
    expect(screen.getByText("provider exploded")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Learn" })).not.toBeInTheDocument();
    await user.click(tabs[2]!);
    expect(screen.getByText(/^Running · /)).toBeInTheDocument();
  });

  it("shows a generic reason for an unknown capture failure", async () => {
    h.search = "view=tabs";
    h.learn.mockImplementation((_id: string, o: { onError: (e: unknown) => void }) => o.onError(new Error("x")));
    const { user } = renderWithProviders(<MultiAgentRunView runId="m1" />);
    await user.click(screen.getByRole("button", { name: /SQL injection/ }));
    await user.click(screen.getByRole("button", { name: "Learn" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Something went wrong. Try again.");
    expect(screen.getByRole("button", { name: "Learn" })).toBeEnabled();
  });

  it("shows 'not found' with a way back for a 404 (AC-98)", () => {
    h.query = { data: undefined, isPending: false, isError: true, error: new ApiError("nope", 404, "not_found") };
    renderWithProviders(<MultiAgentRunView runId="missing" />);
    expect(screen.getByText("Multi-agent run not found")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Back to Multi-Agent Review" })).toHaveAttribute("href", "/multi-agent-review");
  });

  it("shows an error state with retry for other failures (AC-99) and skeletons while loading (AC-97)", async () => {
    h.query = { data: undefined, isPending: false, isError: true, error: new ApiError("boom", 500) };
    const { user, unmount } = renderWithProviders(<MultiAgentRunView runId="m1" />);
    expect(screen.queryByText("Multi-agent run not found")).not.toBeInTheDocument();
    expect(screen.getByText("Could not load this run")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /retry/i }));
    expect(h.refetch).toHaveBeenCalledTimes(1);
    unmount();

    h.query = { data: undefined, isPending: true, isError: false, error: null };
    renderWithProviders(<MultiAgentRunView runId="m1" />);
    expect(document.querySelector('[aria-busy="true"]')).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Multi-Agent Review" })).not.toBeInTheDocument();
  });
});
