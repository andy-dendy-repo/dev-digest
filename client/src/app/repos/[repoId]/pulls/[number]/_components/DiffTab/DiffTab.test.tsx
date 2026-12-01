import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, within } from "@testing-library/react";
import type { PrFile, PrReviewComment, ReviewRecord, SmartDiff } from "@devdigest/shared";
import { renderWithProviders } from "@/test/render";
import { PrProvider } from "../pr-context";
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
    <PrProvider value={{ prId: "pr-1", repoFullName: "acme/api", headSha: "abc" }}>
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
    expect(document.querySelector("[data-smart-diff-role]")).toBeNull();
    const paths = [...document.querySelectorAll("[data-diff-file]")].map((el) => el.getAttribute("data-diff-file"));
    expect(paths).toEqual(FILES.map((f) => f.path));
    expect(screen.getByText("Constant is never used")).toBeInTheDocument();
  });

  it("shows a loading note instead of the flat list while the grouping loads", () => {
    smartDiff = undefined;
    smartLoading = true;
    renderTab(REVIEWS);
    expect(screen.getByText("Grouping files…")).toBeInTheDocument();
    expect(screen.queryByText("src/a.ts")).not.toBeInTheDocument();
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
