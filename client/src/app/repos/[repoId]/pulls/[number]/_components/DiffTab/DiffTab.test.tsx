import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, within } from "@testing-library/react";
import type { PrFile, PrReviewComment, ReviewRecord, SmartDiff } from "@devdigest/shared";
import { renderWithProviders } from "@/test/render";
import { PrProvider } from "../pr-context";
import { bt } from "@/test/brief-messages";
import { finding, review } from "../test-fixtures";

const COMMENT: PrReviewComment = {
  id: 1,
  path: "src/a.ts",
  line: 2,
  original_line: 2,
  side: "RIGHT",
  body: "Why a constant here?",
  user: "octocat",
  created_at: "2026-06-01T00:00:00Z",
  html_url: "https://github.com/x",
  in_reply_to_id: null,
  is_outdated: false,
};

const mutate = vi.fn();
let smartDiff: SmartDiff | undefined;
let smartLoading = false;
let comments: PrReviewComment[] = [];

vi.mock("@/lib/hooks/pulls", () => ({
  usePrComments: () => ({ data: comments }),
  useCreatePrComment: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));
vi.mock("@/lib/hooks/smart-diff", () => ({
  useSmartDiff: () => ({ data: smartDiff, isLoading: smartLoading }),
}));
vi.mock("@/lib/hooks/reviews", () => ({
  useFindingAction: () => ({ mutate, isPending: false }),
}));

import { DiffTab } from "./DiffTab";

const patch = "@@ -1,1 +1,2 @@\n const a = 1;\n+const b = 2;";
const file = (path: string): PrFile => ({ path, additions: 1, deletions: 0, patch });
const FILES: PrFile[] = [
  file("pnpm-lock.yaml"),
  file("src/a.test.ts"),
  file("src/a.ts"),
  file("src/b.ts"),
];

const SMART: SmartDiff = {
  groups: [
    { role: "core", files: [{ path: "src/a.ts", additions: 1, deletions: 0, finding_lines: [2] }, { path: "src/b.ts", additions: 1, deletions: 0, finding_lines: [] }] },
    { role: "tests", files: [{ path: "src/a.test.ts", additions: 1, deletions: 0, finding_lines: [] }] },
    { role: "wiring", files: [] },
    { role: "docs", files: [] },
    { role: "boilerplate", files: [{ path: "pnpm-lock.yaml", additions: 1, deletions: 0, finding_lines: [] }] },
  ],
  split_suggestion: { too_big: false, total_lines: 4, proposed_splits: [] },
};

const REVIEWS: ReviewRecord[] = [
  review({
    id: "r1",
    findings: [finding({ id: "f1", title: "Constant is never used", file: "src/a.ts", start_line: 2, end_line: 2 })],
  }),
];

function renderTab(reviews: ReviewRecord[]) {
  return renderWithProviders(
    <PrProvider value={{ prId: "pr-1", repoId: "repo-1", repoFullName: "acme/api", headSha: "abc" }}>
      <DiffTab prId="pr-1" filesCount={FILES.length} files={FILES} reviews={reviews} canComment />
    </PrProvider>,
  );
}

beforeEach(() => {
  mutate.mockClear();
  smartDiff = SMART;
  smartLoading = false;
  comments = [];
});

describe("DiffTab", () => {
  it("groups files by role with counters, folds boilerplate, and shows findings inline", async () => {
    const { user } = renderTab(REVIEWS);

    // One labelled section per non-empty role, in server order; empty roles are absent.
    const sections = screen.getAllByRole("region");
    expect(sections).toHaveLength(3);
    expect(sections[0]).toHaveAccessibleName("Core");
    expect(sections[1]).toHaveAccessibleName("Tests");
    expect(sections[2]).toHaveAccessibleName("Boilerplate");
    expect(screen.queryByRole("region", { name: "Wiring" })).not.toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Docs" })).not.toBeInTheDocument();

    const core = screen.getByRole("region", { name: "Core" });
    expect(within(core).getByText("● 1")).toBeInTheDocument();
    expect(within(core).getByLabelText("1 file with findings")).toBeInTheDocument();
    expect(within(core).getByText("2 files")).toBeInTheDocument();
    // A reviewed group without findings still shows a zero, singular "1 file".
    const tests = screen.getByRole("region", { name: "Tests" });
    expect(within(tests).getByLabelText("0 files with findings")).toHaveTextContent("● 0");
    expect(within(tests).getByText("1 file")).toBeInTheDocument();

    const boiler = screen.getByRole("button", { name: "Boilerplate" });
    expect(boiler).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("pnpm-lock.yaml")).not.toBeInTheDocument();
    await user.click(boiler);
    expect(boiler).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("pnpm-lock.yaml")).toBeInTheDocument();

    // Comments start shown because a finding exists.
    expect(screen.getByText("Constant is never used")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Hide comments (1)" }));
    expect(screen.queryByText("Constant is never used")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Show comments (1)" }));

    await user.click(screen.getByRole("button", { name: "Accept" }));
    expect(mutate).toHaveBeenCalledWith({ findingId: "f1", action: "accept", prId: "pr-1" });
  });

  it("Original order drops the group headers, keeps PR order and the inline finding", async () => {
    const { user } = renderTab(REVIEWS);
    await user.click(screen.getByRole("button", { name: "Original order" }));

    expect(screen.getByRole("button", { name: "Original order" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "Smart order" })).toHaveAttribute("aria-pressed", "false");
    expect(screen.queryByRole("region")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Core" })).not.toBeInTheDocument();
    const shown = screen.getAllByText(/\.(ts|yaml)$/).map((el) => el.textContent);
    expect(shown).toEqual(FILES.map((f) => f.path));
    expect(screen.getByText("Constant is never used")).toBeInTheDocument();
  });

  it("shows a loading note instead of the flat list while the grouping loads", () => {
    smartDiff = undefined;
    smartLoading = true;
    renderTab(REVIEWS);
    expect(screen.getByText("Grouping files…")).toBeInTheDocument();
    expect(screen.queryByText("src/a.ts")).not.toBeInTheDocument();
  });

  describe("brief target", () => {
    type Target = { file: string; line: number | null };
    const BIG_LOCK: PrFile = { ...file("pnpm-lock.yaml"), additions: 300 };
    const WEIRD = 'src/we"]ird.ts';
    const BIG_FILES: PrFile[] = [BIG_LOCK, file("src/a.test.ts"), file("src/a.ts"), file("src/b.ts"), file(WEIRD)];
    const scroll = vi.fn();

    const tab = (target: Target | null) => (
      <PrProvider value={{ prId: "pr-1", repoId: "repo-1", repoFullName: "acme/api", headSha: "abc" }}>
        <DiffTab prId="pr-1" filesCount={BIG_FILES.length} files={BIG_FILES} reviews={REVIEWS} canComment target={target} />
      </PrProvider>
    );
    const card = (path: string) =>
      [...document.querySelectorAll<HTMLElement>("[data-diff-file]")].find((el) => el.dataset.diffFile === path) ?? null;
    const scrolledTo = (n: number) => scroll.mock.contexts[n] as HTMLElement;
    const focusedCards = () =>
      [...document.querySelectorAll<HTMLElement>("[data-diff-file]")].filter((el) => el.style.outline.includes("var(--accent)"));

    beforeEach(() => {
      scroll.mockClear();
      Element.prototype.scrollIntoView = scroll;
    });

    it("expands a >200-line file inside the collapsed Boilerplate group, outlines and focuses it, and scrolls to the target line (AC-73…AC-75, AC-77, AC-78)", () => {
      renderWithProviders(tab({ file: "pnpm-lock.yaml", line: 2 }));

      expect(screen.getByRole("button", { name: "Boilerplate" })).toHaveAttribute("aria-expanded", "true");
      const lock = card("pnpm-lock.yaml")!;
      expect(lock).toBeInTheDocument();
      expect(within(lock).getByText("const b = 2;")).toBeInTheDocument();
      expect(lock.style.outline).toContain("2px solid var(--accent)");
      expect(lock).toHaveFocus();
      expect(focusedCards()).toEqual([lock]);

      expect(scroll).toHaveBeenCalledTimes(1);
      expect(scrolledTo(0)).toHaveAttribute("data-new-line", "2");
      expect(lock.contains(scrolledTo(0))).toBe(true);
    });

    it("scrolls to the card itself when the line is not in the diff, or when there is no line (AC-76, AC-81)", () => {
      const first = renderWithProviders(tab({ file: "src/a.ts", line: 99 }));
      expect(scroll).toHaveBeenCalledTimes(1);
      expect(scrolledTo(0)).toBe(card("src/a.ts"));
      expect(card("src/a.ts")).toHaveFocus();
      first.unmount();

      scroll.mockClear();
      renderWithProviders(tab({ file: "src/b.ts", line: null }));
      expect(scroll).toHaveBeenCalledTimes(1);
      expect(scrolledTo(0)).toBe(card("src/b.ts"));
      expect(card("src/b.ts")).toHaveFocus();
    });

    it("keeps the outline in Original order without scrolling again, and moves it on the next brief link (AC-74, AC-77)", async () => {
      const { user, rerender } = renderWithProviders(tab({ file: "pnpm-lock.yaml", line: 2 }));
      expect(scroll).toHaveBeenCalledTimes(1);

      await user.click(screen.getByRole("button", { name: "Original order" }));
      expect(screen.queryByRole("region")).not.toBeInTheDocument();
      expect(focusedCards()).toEqual([card("pnpm-lock.yaml")]);
      expect(within(card("pnpm-lock.yaml")!).getByText("const b = 2;")).toBeInTheDocument();
      expect(scroll).toHaveBeenCalledTimes(1);

      // Same link re-rendered: still no second scroll.
      rerender(tab({ file: "pnpm-lock.yaml", line: 2 }));
      expect(scroll).toHaveBeenCalledTimes(1);

      // Another brief link: the outline and the scroll follow it.
      rerender(tab({ file: "src/a.ts", line: 2 }));
      expect(focusedCards()).toEqual([card("src/a.ts")]);
      expect(scroll).toHaveBeenCalledTimes(2);
      expect(card("src/a.ts")!.contains(scrolledTo(1))).toBe(true);
      expect(card("src/a.ts")).toHaveFocus();
    });

    it("shows the not-in-diff notice for a file outside the PR, with no outline and no scroll (AC-83)", () => {
      renderWithProviders(tab({ file: "src/ghost.ts", line: 4 }));
      expect(screen.getByText(bt("notInDiff"))).toBeInTheDocument();
      expect(focusedCards()).toEqual([]);
      expect(scroll).not.toHaveBeenCalled();
    });

    it("shows no notice and no outline without a target", () => {
      renderWithProviders(tab(null));
      expect(screen.queryByText(bt("notInDiff"))).not.toBeInTheDocument();
      expect(focusedCards()).toEqual([]);
      expect(scroll).not.toHaveBeenCalled();
    });

    it("a path containing a quote and bracket neither throws nor injects into a selector", () => {
      renderWithProviders(tab({ file: WEIRD, line: 2 }));
      const weird = card(WEIRD)!;
      expect(weird).toHaveFocus();
      expect(focusedCards()).toEqual([weird]);

      renderWithProviders(tab({ file: 'nope"] , [x', line: 1 }));
      expect(screen.getAllByText(bt("notInDiff"))).toHaveLength(1);
    });
  });

  it("without a review shows the note and no counter, and keeps GitHub comments hidden until asked", async () => {
    comments = [COMMENT];
    const { user } = renderTab([]);
    expect(screen.getByText(/No review yet/)).toBeInTheDocument();
    expect(screen.queryByText(/^●/)).not.toBeInTheDocument();

    expect(screen.getByText("Files changed · 4 files")).toBeInTheDocument();
    expect(screen.queryByText("Why a constant here?")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Show comments (1)" }));
    expect(screen.getByText("Why a constant here?")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Hide comments (1)" })).toBeInTheDocument();
  });
});
