import { describe, it, expect } from "vitest";
import { screen, within } from "@testing-library/react";
import { renderWithProviders } from "@/test/render";
import { column, finding, group, take } from "@/test/multi-agent-fixtures";
import { DisagreementsSection } from "./DisagreementsSection";

const sec = finding({ id: "f-sec", severity: "CRITICAL", title: "SQL injection", file: "src/db.ts", start_line: 7 });
const perf = finding({ id: "f-perf", severity: "WARNING", title: "Slow query", file: "src/db.ts", start_line: 8 });

const columns = [
  column({ run_id: "r1", agent_name: "General", findings: [] }),
  column({ run_id: "r2", agent_name: "Performance", findings: [perf] }),
  column({ run_id: "r3", agent_name: "Security", findings: [sec] }),
];

const conflict = group({
  id: "g1",
  file: "src/db.ts",
  line: 7,
  title: "SQL injection",
  conflict: true,
  members: [
    { finding_id: "f-perf", run_id: "r2", agent_id: "a2" },
    { finding_id: "f-sec", run_id: "r3", agent_id: "a3" },
  ],
  takes: [
    take({ run_id: "r1", agent_name: "General", take: "did_not_flag" }),
    take({ run_id: "r2", agent_name: "Performance", take: "WARNING", note: "Slow query" }),
    take({ run_id: "r3", agent_name: "Security", take: "CRITICAL", note: "SQL injection" }),
  ],
});
const agreeing = group({
  id: "g2",
  file: "src/x.ts",
  line: 3,
  title: "Unused import",
  conflict: false,
  takes: [take({ run_id: "r2", agent_name: "Performance", take: "SUGGESTION" }), take({ run_id: "r3", agent_name: "Security", take: "SUGGESTION" })],
});

describe("DisagreementsSection", () => {
  it("shows a cell per take, hides agreeing groups with the toggle, and expands the original findings (AC-89–93)", async () => {
    const { user } = renderWithProviders(<DisagreementsSection groups={[conflict, agreeing]} columns={columns} />);

    expect(screen.getByRole("heading", { name: "Where agents disagree" })).toBeInTheDocument();
    const toggle = screen.getByRole("switch", { name: "Show only conflicts" });
    expect(toggle).toHaveAttribute("aria-checked", "false");
    expect(screen.queryByText("Updates as agents finish")).not.toBeInTheDocument();

    let cards = screen.getAllByTestId("finding-group");
    expect(cards).toHaveLength(2);
    const first = within(cards[0]!);
    expect(first.getByText("src/db.ts:7")).toBeInTheDocument();
    expect(first.getByText("General")).toBeInTheDocument();
    expect(first.getByText("did not flag")).toBeInTheDocument();
    expect(first.getByText("Performance")).toBeInTheDocument();
    expect(first.getByText("Security")).toBeInTheDocument();
    expect(first.getByText("Slow query")).toBeInTheDocument(); // note of the Performance take
    expect(first.getAllByText(/critical/i).length).toBeGreaterThan(0);

    await user.click(toggle);
    expect(toggle).toHaveAttribute("aria-checked", "true");
    cards = screen.getAllByTestId("finding-group");
    expect(cards).toHaveLength(1);
    expect(within(cards[0]!).getByText("src/db.ts:7")).toBeInTheDocument();

    // expanding lists the original findings with their agent and location
    const head = within(cards[0]!).getByRole("button", { name: /src\/db\.ts:7/ });
    expect(head).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("list", { name: "Findings in this group" })).not.toBeInTheDocument();
    await user.click(head);
    expect(head).toHaveAttribute("aria-expanded", "true");
    const members = within(screen.getByRole("list", { name: "Findings in this group" })).getAllByRole("listitem");
    expect(members).toHaveLength(2);
    expect(within(members[0]!).getByText("Performance")).toBeInTheDocument();
    expect(within(members[0]!).getByText("src/db.ts:8")).toBeInTheDocument();
    expect(within(members[1]!).getByText("Security")).toBeInTheDocument();
    expect(within(members[1]!).getByText("src/db.ts:7")).toBeInTheDocument();
  });

  it("the 'Show only conflicts' switch works from the keyboard (AC-101)", async () => {
    const { user } = renderWithProviders(<DisagreementsSection groups={[conflict, agreeing]} columns={columns} />);
    const toggle = screen.getByRole("switch", { name: "Show only conflicts" });

    toggle.focus();
    expect(toggle).toHaveFocus();
    await user.keyboard(" ");
    expect(toggle).toHaveAttribute("aria-checked", "true");
    expect(screen.getAllByTestId("finding-group")).toHaveLength(1);
    await user.keyboard("{Enter}");
    expect(toggle).toHaveAttribute("aria-checked", "false");
    expect(screen.getAllByTestId("finding-group")).toHaveLength(2);
  });

  it("shows 'no result' for an agent that failed", () => {
    const failed = group({
      id: "g3",
      takes: [take({ run_id: "r1", agent_name: "General", take: "no_result" }), take({ run_id: "r2", agent_name: "Performance", take: "WARNING" })],
    });
    renderWithProviders(<DisagreementsSection groups={[failed]} columns={columns} />);
    expect(screen.getByText("no result")).toBeInTheDocument();
  });

  it("says 'All agents agree.' when only conflicts are shown and there are none (AC-94)", async () => {
    const { user } = renderWithProviders(<DisagreementsSection groups={[agreeing]} columns={columns} />);
    expect(screen.getAllByTestId("finding-group")).toHaveLength(1);
    expect(screen.queryByText("All agents agree.")).not.toBeInTheDocument();

    await user.click(screen.getByRole("switch", { name: "Show only conflicts" }));
    expect(screen.queryByTestId("finding-group")).not.toBeInTheDocument();
    expect(screen.getByText("All agents agree.")).toBeInTheDocument();
  });

  it("says 'No findings to compare.' when no column has findings (AC-95)", () => {
    renderWithProviders(
      <DisagreementsSection groups={[]} columns={[column({ run_id: "r1" }), column({ run_id: "r2" })]} />,
    );
    expect(screen.getByText("No findings to compare.")).toBeInTheDocument();
    expect(screen.queryByText("All agents agree.")).not.toBeInTheDocument();
  });

  it("notes that it updates while an agent is still running (AC-96)", () => {
    renderWithProviders(
      <DisagreementsSection groups={[]} columns={[column({ run_id: "r1", status: "running" }), column({ run_id: "r2" })]} />,
    );
    expect(screen.getByText("Updates as agents finish")).toBeInTheDocument();
  });
});
