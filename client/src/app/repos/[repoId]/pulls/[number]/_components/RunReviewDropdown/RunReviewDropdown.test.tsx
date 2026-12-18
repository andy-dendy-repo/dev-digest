import { describe, it, expect, beforeEach, vi } from "vitest";
import { screen } from "@testing-library/react";
import { renderWithProviders } from "@/test/render";

const push = vi.fn();
const mutateAsync = vi.fn();
let isPending = false;

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push, replace: vi.fn() }),
}));
vi.mock("@/lib/hooks/agents", () => ({
  useAgents: () => ({
    data: [
      { id: "a1", name: "Security", model: "gpt-4.1", enabled: true },
      { id: "a2", name: "Performance", model: "gpt-4.1", enabled: true },
      { id: "a3", name: "Style", model: "gpt-4.1", enabled: false },
    ],
  }),
}));
vi.mock("@/lib/hooks/multi-agent", () => ({
  useRunEstimates: () => ({
    data: [{ agent_id: "a1", runs: 3, avg_duration_ms: 42000, avg_cost_usd: 0.1 }],
  }),
}));
vi.mock("@/lib/hooks/reviews", () => ({
  useRunReview: () => ({ mutateAsync, isPending }),
}));

import { RunReviewDropdown } from "./RunReviewDropdown";

beforeEach(() => {
  push.mockReset();
  mutateAsync.mockReset();
  isPending = false;
});

const open = async (user: ReturnType<typeof renderWithProviders>["user"]) => {
  await user.click(screen.getByRole("button", { name: "Run Review" }));
  return screen.getByRole("dialog", { name: "Pick agents to run" });
};

describe("RunReviewDropdown agent picker", () => {
  it("pre-checks enabled agents, shows estimates, and Clear disables the run button (AC-41–44)", async () => {
    const { user } = renderWithProviders(<RunReviewDropdown prId="pr1" />);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    const trigger = screen.getByRole("button", { name: "Run Review" });
    expect(trigger).toHaveAttribute("aria-expanded", "false");

    await open(user);
    expect(trigger).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("checkbox", { name: /Security/ })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: /Performance/ })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: /Style/ })).not.toBeChecked();
    expect(screen.getAllByText("—")).toHaveLength(2); // no estimate for Performance and Style
    expect(screen.getByRole("button", { name: "Run multi-agent review (2)" })).toBeEnabled();

    await user.click(screen.getByRole("checkbox", { name: /Style/ }));
    expect(screen.getByRole("button", { name: "Run multi-agent review (3)" })).toBeEnabled();
    await user.click(screen.getByRole("checkbox", { name: /Style/ }));

    await user.click(screen.getByRole("button", { name: "Clear" }));
    expect(screen.getByRole("checkbox", { name: /Security/ })).not.toBeChecked();
    expect(screen.getByRole("button", { name: "Run review" })).toBeDisabled();

    await user.click(screen.getByRole("checkbox", { name: /Style/ }));
    expect(screen.getByRole("button", { name: "Run review" })).toBeEnabled();
    await user.click(screen.getByRole("checkbox", { name: /Security/ }));
    expect(screen.getByRole("button", { name: "Run multi-agent review (2)" })).toBeEnabled();
  });

  it("closes on Escape and on an outside press", async () => {
    const { user } = renderWithProviders(
      <div>
        <button type="button">outside</button>
        <RunReviewDropdown prId="pr1" />
      </div>,
    );
    await open(user);
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    await open(user);
    await user.click(screen.getByRole("button", { name: "outside" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("runs two or more agents as one multi-agent run and opens its results page (AC-47)", async () => {
    mutateAsync.mockResolvedValue({ runs: [], multi_agent_run_id: "m9" });
    const onRunStart = vi.fn();
    const { user } = renderWithProviders(<RunReviewDropdown prId="pr1" onRunStart={onRunStart} />);
    await open(user);
    await user.click(screen.getByRole("button", { name: "Run multi-agent review (2)" }));

    expect(mutateAsync).toHaveBeenCalledWith({ prId: "pr1", agentIds: ["a1", "a2"] });
    expect(push).toHaveBeenCalledWith("/multi-agent-review/m9");
    expect(onRunStart).not.toHaveBeenCalled();
  });

  it("runs one agent as a single run: onRunStart, agentId, then the run ids (AC-104)", async () => {
    mutateAsync.mockResolvedValue({ runs: [{ run_id: "r1" }], multi_agent_run_id: null });
    const onRunStart = vi.fn();
    const onRunsStarted = vi.fn();
    const onRunSettled = vi.fn();
    const { user } = renderWithProviders(
      <RunReviewDropdown
        prId="pr1"
        onRunStart={onRunStart}
        onRunsStarted={onRunsStarted}
        onRunSettled={onRunSettled}
      />,
    );
    await open(user);
    await user.click(screen.getByRole("button", { name: "Clear" }));
    await user.click(screen.getByRole("checkbox", { name: /Security/ }));
    await user.click(screen.getByRole("button", { name: "Run review" }));

    expect(onRunStart).toHaveBeenCalledTimes(1);
    expect(mutateAsync).toHaveBeenCalledWith({ prId: "pr1", agentId: "a1" });
    expect(onRunsStarted).toHaveBeenCalledWith(["r1"]);
    expect(onRunSettled).toHaveBeenCalledTimes(1);
    expect(push).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("keeps the panel and selection when the request fails (AC-50)", async () => {
    mutateAsync.mockRejectedValue(new Error("boom"));
    const { user } = renderWithProviders(<RunReviewDropdown prId="pr1" />);
    await open(user);
    await user.click(screen.getByRole("checkbox", { name: /Performance/ }));
    await user.click(screen.getByRole("button", { name: "Run review" }));

    expect(push).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: /Security/ })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: /Performance/ })).not.toBeChecked();
  });

  it("disables the run button while the request is pending (AC-49) and links to agents (AC-48)", async () => {
    const { user, rerender } = renderWithProviders(<RunReviewDropdown prId="pr1" />);
    await open(user);
    expect(screen.getByRole("button", { name: "Run multi-agent review (2)" })).toBeEnabled();
    isPending = true;
    rerender(<RunReviewDropdown prId="pr1" />);
    const run = screen
      .getAllByRole("button")
      .find((b) => /Run multi-agent review/.test(b.textContent ?? ""));
    expect(run).toBeDisabled();

    await user.click(screen.getByRole("button", { name: /Configure agents/ }));
    expect(push).toHaveBeenCalledWith("/agents");
  });
});
