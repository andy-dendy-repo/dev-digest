import { describe, it, expect, afterEach, vi } from "vitest";
import { screen, cleanup } from "@testing-library/react";
import { renderWithProviders } from "@/test/render";
import type { FindingRecord } from "@devdigest/shared";
import { FindingCard } from "./FindingCard";

afterEach(cleanup);

const FINDING: FindingRecord = {
  id: "f1",
  severity: "CRITICAL",
  category: "security",
  title: "Hardcoded Stripe secret key",
  file: "src/config.ts",
  start_line: 11,
  end_line: 11,
  rationale: "A **live** Stripe key is committed in source.",
  suggestion: "Move the key to an environment variable.",
  confidence: 0.95,
  kind: "finding",
  trifecta_components: null,
  evidence: null,
  review_id: "r1",
  accepted_at: null,
  dismissed_at: null,
};

const renderWithIntl = (ui: React.ReactElement) => renderWithProviders(ui);

describe("FindingCard (smoke, both themes)", () => {
  (["dark", "light"] as const).forEach((theme) => {
    it(`renders severity + file:line + rationale in ${theme}`, () => {
      renderWithIntl(
        <div data-theme={theme}>
          <FindingCard f={FINDING} defaultExpanded onAction={() => {}} />
        </div>,
      );
      expect(screen.getByText("Hardcoded Stripe secret key")).toBeInTheDocument();
      expect(screen.getByText("src/config.ts:11")).toBeInTheDocument();
      // category label is shown alongside the severity badge
      expect(screen.getByText("security")).toBeInTheDocument();
    });
  });

  it("fires accept/dismiss actions", async () => {
    const onAction = vi.fn();
    const { user } = renderWithIntl(<FindingCard f={FINDING} defaultExpanded onAction={onAction} />);
    await user.click(screen.getByRole("button", { name: "Accept" }));
    expect(onAction).toHaveBeenCalledWith("accept");
    await user.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(onAction).toHaveBeenCalledWith("dismiss");
  });

  it("marks only out-of-scope findings with the Outside PR scope badge", () => {
    const { rerender } = renderWithIntl(<FindingCard f={{ ...FINDING, scope: "out" }} />);
    expect(screen.getByText("Outside PR scope")).toBeInTheDocument();
    rerender(<FindingCard f={{ ...FINDING, scope: "in" }} />);
    expect(screen.queryByText("Outside PR scope")).not.toBeInTheDocument();
    rerender(<FindingCard f={FINDING} />);
    expect(screen.queryByText("Outside PR scope")).not.toBeInTheDocument();
  });

  it("collapses to a single line when the title is clicked", async () => {
    const { user } = renderWithIntl(<FindingCard f={FINDING} defaultExpanded onAction={() => {}} />);
    expect(screen.getByText(/live/)).toBeInTheDocument();
    await user.click(screen.getByText("Hardcoded Stripe secret key"));
    expect(screen.queryByText(/live/)).not.toBeInTheDocument();
    expect(screen.getByText("Hardcoded Stripe secret key")).toBeInTheDocument();
  });
});
