import { describe, it, expect, vi } from "vitest";
import { screen } from "@testing-library/react";
import { renderWithProviders } from "@/test/render";
import { bt } from "@/test/brief-messages";
import { briefRecord, CHANGED_PATHS } from "@/test/brief-fixtures";
import { RiskAreas } from "./RiskAreas";

const risks = briefRecord().risks.risks;

function renderRisks(over: { risks?: typeof risks; loading?: boolean } = {}) {
  const onOpenFile = vi.fn();
  const view = renderWithProviders(
    <RiskAreas risks={over.risks ?? risks} changedPaths={CHANGED_PATHS} onOpenFile={onOpenFile} loading={over.loading} />,
  );
  return { onOpenFile, ...view };
}

describe("RiskAreas", () => {
  it("lists risks in stored order with severity text and file refs; the chevron toggles a plain-text explanation", async () => {
    const { user } = renderRisks();

    expect(screen.getByText(bt("risks.title"))).toBeInTheDocument();
    const titles = screen.getAllByText(/^(Override table readable|Limiter lookup adds|Public list endpoint)/);
    expect(titles.map((el) => el.textContent)).toEqual(risks.map((r) => r.title));
    // severity is conveyed in text, not by colour alone (AC-9)
    expect(screen.getByText(bt("risks.severity.high"))).toBeInTheDocument();
    expect(screen.getByText(bt("risks.severity.medium"))).toBeInTheDocument();
    expect(screen.getByText(bt("risks.severity.low"))).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /src\/config\.ts:11/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /src\/limiter\.ts/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /src\/api\/public\/index\.ts:23-30/ })).toBeInTheDocument();

    // Risks start collapsed; the chevron exposes its state (AC-86) and reveals the text verbatim.
    const explanation = risks[0]!.explanation;
    const chevrons = screen.getAllByRole("button", { expanded: false });
    expect(chevrons).toHaveLength(3);
    const hidden = screen.queryByText(explanation);
    if (hidden) expect(hidden).not.toBeVisible();

    await user.click(chevrons[0]!);
    expect(screen.getByText(explanation)).toBeVisible();
    expect(screen.getAllByRole("button", { expanded: true })).toHaveLength(1);
    expect(screen.getAllByRole("button", { expanded: false })).toHaveLength(2);

    await user.click(screen.getByRole("button", { expanded: true }));
    expect(screen.getAllByRole("button", { expanded: false })).toHaveLength(3);
  });

  it("Enter on a focused file ref of a changed file opens it at that line; a ref without a line passes null", async () => {
    const { user, onOpenFile } = renderRisks();

    screen.getByRole("button", { name: /src\/config\.ts:11/ }).focus();
    await user.keyboard("{Enter}");
    expect(onOpenFile).toHaveBeenCalledTimes(1);
    expect(onOpenFile).toHaveBeenLastCalledWith("src/config.ts", 11);

    screen.getByRole("button", { name: /src\/limiter\.ts/ }).focus();
    await user.keyboard("{Enter}");
    expect(onOpenFile).toHaveBeenLastCalledWith("src/limiter.ts", null);
  });

  it("a ref to a file outside the PR diff (blast caller) shows a polite notice and opens nothing", async () => {
    const { user, onOpenFile } = renderRisks();
    expect(screen.queryByText(bt("notInDiff"))).not.toBeInTheDocument();

    const ref = screen.getByRole("button", { name: /src\/api\/public\/index\.ts:23-30/ });
    await user.click(ref);

    expect(onOpenFile).not.toHaveBeenCalled();
    // ToastProvider also mounts a role="status" region, so pick ours by its text.
    const status = screen.getAllByRole("status").find((el) => el.textContent === bt("notInDiff"));
    expect(status).toBeDefined();
    expect(status!).toHaveAttribute("aria-live", "polite");
    // it belongs to the risk row of the clicked ref (the third risk), not to another one
    const row = ref.closest("li");
    expect(row).not.toBeNull();
    expect(row).toContainElement(status!);
    expect(row).toHaveTextContent(risks[2]!.title);
  });

  it("an empty list says so; loading shows skeleton rows instead of risks or the empty text", () => {
    const empty = renderRisks({ risks: [] });
    expect(screen.getByText(bt("risks.empty"))).toBeInTheDocument();
    empty.unmount();

    const loading = renderRisks({ loading: true });
    expect(screen.getByText(bt("risks.title"))).toBeInTheDocument();
    expect(screen.queryByText(bt("risks.empty"))).not.toBeInTheDocument();
    expect(screen.queryByText(risks[0]!.title)).not.toBeInTheDocument();
    expect(loading.container.querySelectorAll(".skeleton").length).toBeGreaterThan(0);
  });
});
