import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, within } from "@testing-library/react";
import type { PrBriefResponse } from "@devdigest/shared";
import { renderWithProviders, messages } from "@/test/render";
import { bt } from "@/test/brief-messages";
import { briefRecord, briefResponse, CHANGED_PATHS } from "@/test/brief-fixtures";
import { PrProvider } from "../pr-context";
import { blastFixture } from "../BlastRadiusCard/test-fixtures";
import { intentRecord } from "../test-fixtures";

const h = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock("@/lib/api", async (orig) => {
  const actual = await orig<typeof import("@/lib/api")>();
  return { ...actual, api: { ...actual.api, get: h.get, post: h.post } };
});
vi.mock("@/lib/hooks/intent", () => ({
  usePrIntent: () => ({ data: { status: "ready", intent: intentRecord() }, isError: false, refetch: vi.fn() }),
  useRederiveIntent: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock("@/lib/hooks/blast", () => ({
  usePrBlast: () => ({ data: blastFixture(), isError: false, refetch: vi.fn() }),
  usePrHistory: () => ({ data: undefined, isLoading: false, isError: false, refetch: vi.fn() }),
}));
vi.mock("@/lib/hooks/repo-intel", () => ({
  useResyncRepoIntel: () => ({ mutate: vi.fn(), isPending: false }),
}));

import { OverviewTab } from "./OverviewTab";

const DESCRIPTION = "Full PR description for the overview.";
const overview = messages.prReview as unknown as { overview: { description: string } };

function renderOverview(response: PrBriefResponse) {
  h.get.mockResolvedValue(response);
  const onOpenFile = vi.fn();
  const view = renderWithProviders(
    <PrProvider value={{ prId: "pr-1", repoId: "repo-1", repoFullName: "acme/api", headSha: "abc123" }}>
      <OverviewTab prBody={DESCRIPTION} reviews={[]} changedPaths={CHANGED_PATHS} onOpenFile={onOpenFile} />
    </PrProvider>,
  );
  return { onOpenFile, ...view };
}

/** True when `b` comes after `a` in document order. */
const follows = (a: Node, b: Node) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
const intentRegion = () => screen.getByRole("region", { name: "Intent" });
const blastRegion = () => screen.getByRole("region", { name: "Blast radius" });
const focusRegion = () => screen.getByRole("region", { name: bt("focus.title") });
const sectionLabel = () => screen.getByText(new RegExp(bt("section.label"), "i"));

beforeEach(() => {
  vi.clearAllMocks();
});

describe("OverviewTab", () => {
  it("ready brief: PR BRIEF, then Intent with Risk areas inside, Blast, Review focus, and the description last in a two-column row", async () => {
    const brief = briefRecord();
    const { container } = renderOverview(briefResponse("ready", brief));
    await screen.findByText(brief.summary);

    expect(follows(sectionLabel(), intentRegion())).toBe(true);
    expect(within(intentRegion()).getByText(bt("risks.title"))).toBeInTheDocument();
    expect(within(intentRegion()).getByText(brief.risks.risks[0]!.title)).toBeInTheDocument();
    expect(follows(blastRegion(), focusRegion())).toBe(true);
    expect(within(focusRegion()).getByText("2")).toBeInTheDocument();
    expect(follows(focusRegion(), screen.getByText(overview.overview.description))).toBe(true);
    expect(screen.getByText(DESCRIPTION)).toBeInTheDocument();

    // Intent and Blast share one grid row with two equal columns from 960 px (AC-5, AC-6); Review focus is outside it.
    const row = container.querySelector<HTMLElement>("[data-brief-row]");
    expect(row).not.toBeNull();
    expect(row).toContainElement(intentRegion());
    expect(row).toContainElement(blastRegion());
    expect(row).not.toContainElement(focusRegion());
    expect(row!.style.gridTemplateColumns).toContain("repeat(auto-fit, minmax(min(100%, 472px), 1fr))");
    expect(row!.style.gap).toBe("16px");
    expect(h.post).not.toHaveBeenCalled();
  });

  it("no brief: no Risk areas or Review focus, the stacked cards stay, and the description is below them", async () => {
    const { container } = renderOverview(briefResponse("none", null));
    await screen.findByText(bt("empty.text"));

    expect(screen.queryByText(bt("risks.title"))).not.toBeInTheDocument();
    expect(screen.queryByText(bt("focus.title"))).not.toBeInTheDocument();
    expect(container.querySelector("[data-brief-row]")).toBeNull();
    expect(follows(sectionLabel(), intentRegion())).toBe(true);
    expect(follows(blastRegion(), screen.getByText(overview.overview.description))).toBe(true);
  });

  it("stale brief keeps its summary, risks and focus visible (AC-89)", async () => {
    const brief = briefRecord();
    renderOverview(briefResponse("stale", brief));

    expect(await screen.findByText(brief.summary)).toBeInTheDocument();
    expect(screen.getByText(bt("banner.outdated"))).toBeInTheDocument();
    expect(within(intentRegion()).getByText(brief.risks.risks[1]!.title)).toBeInTheDocument();
    expect(within(focusRegion()).getByText(new RegExp(brief.review_focus[1]!.reason))).toBeInTheDocument();
  });

  it("clicking a Review focus item opens that file at that line through onOpenFile", async () => {
    const brief = briefRecord();
    const { user, onOpenFile } = renderOverview(briefResponse("ready", brief));
    await screen.findByText(brief.summary);

    await user.click(
      within(focusRegion()).getByRole("button", { name: (n) => n.includes("src/limiter.ts:42") }),
    );
    expect(onOpenFile).toHaveBeenCalledTimes(1);
    expect(onOpenFile).toHaveBeenCalledWith("src/limiter.ts", 42);
  });

  it("GET status generating with brief null → skeletons in banner, Risk areas and Review focus, 'Generating brief…' status, Generate disabled", async () => {
    const { container } = renderOverview(briefResponse("generating", null));

    const generate = await screen.findByRole("button", { name: bt("empty.generate") });
    expect(generate).toBeDisabled();
    expect(screen.getAllByRole("status").some((el) => el.textContent?.includes(bt("section.generating")))).toBe(true);

    // single generating layout: the grid row with Risk areas in the Intent card, then Review focus
    const row = container.querySelector("[data-brief-row]");
    expect(row).not.toBeNull();
    expect(row).toContainElement(intentRegion());
    expect(within(intentRegion()).getByText(bt("risks.title"))).toBeInTheDocument();
    expect(within(intentRegion()).queryByText(bt("risks.empty"))).not.toBeInTheDocument();
    expect(intentRegion().querySelectorAll(".skeleton").length).toBeGreaterThan(0);

    expect(focusRegion().querySelectorAll(".skeleton").length).toBeGreaterThan(0);
    expect(within(focusRegion()).queryByText(bt("focus.empty"))).not.toBeInTheDocument();

    const bannerSkeletons = [...container.querySelectorAll(".skeleton")].filter(
      (el) => !intentRegion().contains(el) && !focusRegion().contains(el) && !blastRegion().contains(el),
    );
    expect(bannerSkeletons.length).toBeGreaterThan(0);
    expect(h.post).not.toHaveBeenCalled();
  });
});
