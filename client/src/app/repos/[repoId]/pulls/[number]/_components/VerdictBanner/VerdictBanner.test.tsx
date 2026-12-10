import { describe, it, expect, afterEach } from "vitest";
import { screen, cleanup } from "@testing-library/react";
import { renderWithProviders } from "@/test/render";
import { VerdictBanner } from "./VerdictBanner";

afterEach(cleanup);

const renderWithIntl = (ui: React.ReactElement) => renderWithProviders(ui);

describe("VerdictBanner (smoke)", () => {
  it("shows verdict label + score + finding/blocker counts", () => {
    renderWithIntl(
      <VerdictBanner
        verdict="request_changes"
        summary="Hardcoded secret introduced."
        score={42}
        findingsCount={1}
        blockers={1}
        agentName="Security Reviewer"
      />,
    );
    expect(screen.getByText("Request changes")).toBeInTheDocument();
    expect(screen.getByText("42")).toBeInTheDocument();
    expect(screen.getByText(/1 findings · 1 blockers/)).toBeInTheDocument();
    // no run cost passed → no cost badge
    expect(screen.queryByTestId("run-cost")).not.toBeInTheDocument();
  });

  it("shows the run cost with the token split (M1 run cost badge)", () => {
    renderWithIntl(
      <VerdictBanner
        verdict="comment"
        summary={null}
        score={80}
        findingsCount={0}
        blockers={0}
        cost={{ costUsd: 0.014, tokensIn: 8210, tokensOut: 1290 }}
      />,
    );
    expect(screen.getByTitle(/^Run cost/)).toHaveTextContent("$0.014 · 8.2K→1.3K");
  });

  it("shows the out-of-scope filtered count only when it is above zero", () => {
    const base = { verdict: "comment", summary: null, score: 80, findingsCount: 0, blockers: 0 } as const;
    const { rerender } = renderWithIntl(<VerdictBanner {...base} scopeFiltered={3} />);
    expect(screen.getByText("3 out-of-scope comments filtered")).toBeInTheDocument();
    rerender(<VerdictBanner {...base} scopeFiltered={1} />);
    expect(screen.getByText("1 out-of-scope comment filtered")).toBeInTheDocument();
    rerender(<VerdictBanner {...base} scopeFiltered={0} />);
    expect(screen.queryByText(/out-of-scope/)).not.toBeInTheDocument();
    rerender(<VerdictBanner {...base} scopeFiltered={null} />);
    expect(screen.queryByText(/out-of-scope/)).not.toBeInTheDocument();
  });

  it("verdict={null} shows only the summary: no verdict label, findings pill or PR SCORE (SPEC-02 AC-22)", () => {
    renderWithIntl(
      <VerdictBanner verdict={null} summary="What and why." score={80} findingsCount={2} blockers={1} />,
    );
    expect(screen.getByText("What and why.")).toBeInTheDocument();
    expect(screen.queryByText("PR SCORE")).not.toBeInTheDocument();
    expect(screen.queryByText(/findings/)).not.toBeInTheDocument();
    expect(screen.queryByText("Request changes")).not.toBeInTheDocument();
    expect(screen.queryByText("Comment")).not.toBeInTheDocument();
    expect(screen.queryByText("Approve")).not.toBeInTheDocument();
  });

  it("renders the aside slot and the children below the summary, with or without a verdict", () => {
    const { rerender } = renderWithIntl(
      <VerdictBanner verdict="comment" summary="Summary text." score={80} findingsCount={0} blockers={0} aside={<button>Aside action</button>}>
        <p>Child line</p>
      </VerdictBanner>,
    );
    expect(screen.getByRole("button", { name: "Aside action" })).toBeInTheDocument();
    const summary = screen.getByText("Summary text.");
    const child = screen.getByText("Child line");
    expect(summary.compareDocumentPosition(child) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByText("PR SCORE")).toBeInTheDocument();

    rerender(
      <VerdictBanner verdict={null} summary="Summary text." score={null} findingsCount={0} blockers={0} aside={<button>Aside action</button>}>
        <p>Child line</p>
      </VerdictBanner>,
    );
    expect(screen.getByRole("button", { name: "Aside action" })).toBeInTheDocument();
    expect(screen.getByText("Child line")).toBeInTheDocument();
  });
});
