import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, within } from "@testing-library/react";
import type { ProjectContextDocument, ProjectContextListing } from "@devdigest/shared";
import { renderWithProviders } from "@/test/render";

const h = vi.hoisted(() => ({
  state: { data: undefined as unknown, isLoading: false, isError: false, isFetching: false },
  refetch: vi.fn(),
}));

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }) }));
vi.mock("@/components/app-shell", () => ({
  AppShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock("@/lib/repo-context", () => ({ useRepoNotFound: () => false }));
vi.mock("@/lib/hooks/project-context", () => ({
  useContextListing: () => ({ ...h.state, refetch: h.refetch }),
  useContextDocument: (_repoId: string, path: string) => ({
    data: { path, type: "specs", tokens: 1, content: `# Preview of ${path}`, used_by_agents: 0 },
    isLoading: false,
    isError: false,
  }),
}));

import { ProjectContextView } from "./ProjectContextView";

const doc = (path: string, type: ProjectContextDocument["type"], tokens: number | null, used = 0): ProjectContextDocument => ({
  path,
  type,
  tokens,
  size_bytes: 10,
  used_by_agents: used,
});
const listing = (over: Partial<ProjectContextListing> = {}): ProjectContextListing => ({
  roots: ["**/{specs,docs,insights}/**/*.md"],
  scanned_at: new Date().toISOString(),
  cloning: false,
  files_total: 3,
  tokens_total: 1234,
  truncated: false,
  documents: [doc("specs/a.md", "specs", 10, 2), doc("docs/b.md", "docs", 20, 1), doc("insights/c.md", "insights", null)],
  ...over,
});

beforeEach(() => {
  vi.clearAllMocks();
  h.state = { data: listing(), isLoading: false, isError: false, isFetching: false };
});

describe("ProjectContextView", () => {
  it("lists the documents with tokens and footer totals, and previews the selection with its usage", async () => {
    const { user } = renderWithProviders(<ProjectContextView repoId="r1" />);

    const list = screen.getByRole("list", { name: "Project documents" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(3);
    expect(within(list).getByText("10 tok")).toBeInTheDocument();
    expect(within(list).getByText("—")).toBeInTheDocument();
    expect(screen.getByText(/Indexed: 3 files · 1,234 tokens total · last /)).toBeInTheDocument();

    // The first document is selected by default.
    expect(screen.getByRole("heading", { name: "Preview of specs/a.md" })).toBeInTheDocument();
    expect(screen.getByText("Used by 2 agents")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "docs/b.md" }));
    expect(screen.getByRole("heading", { name: "Preview of docs/b.md" })).toBeInTheDocument();
    expect(screen.getByText("Used by 1 agent")).toBeInTheDocument();
  });

  it("refreshes by refetching the listing", async () => {
    const { user } = renderWithProviders(<ProjectContextView repoId="r1" />);
    await user.click(screen.getByRole("button", { name: "Refresh" }));
    expect(h.refetch).toHaveBeenCalledTimes(1);
  });

  it("offers no edit, new, upload, rename or delete controls (AC-12)", () => {
    renderWithProviders(<ProjectContextView repoId="r1" />);
    const names = screen.getAllByRole("button").map((b) => b.textContent ?? b.getAttribute("aria-label") ?? "");
    expect(names.filter((n) => /edit|new|upload|rename|delete/i.test(n))).toEqual([]);
  });

  it("covers loading, error with retry, empty, cloning and the cap notice", async () => {
    h.state = { data: undefined, isLoading: true, isError: false, isFetching: true };
    const first = renderWithProviders(<ProjectContextView repoId="r1" />);
    // Skeletons have no role; the busy wrapper holds a list pane and a preview pane.
    const busy = document.querySelector('[aria-busy="true"]')!;
    expect(busy).not.toBeNull();
    const [listPane, previewPane] = Array.from(busy.children);
    expect(listPane!.querySelectorAll(".skeleton")).toHaveLength(6);
    expect(previewPane).toHaveClass("skeleton");
    first.unmount();

    h.state = { data: undefined, isLoading: false, isError: true, isFetching: false };
    const second = renderWithProviders(<ProjectContextView repoId="r1" />);
    await second.user.click(screen.getByRole("button", { name: /retry/i }));
    expect(h.refetch).toHaveBeenCalled();
    second.unmount();

    h.state = { data: listing({ documents: [], files_total: 0, tokens_total: 0 }), isLoading: false, isError: false, isFetching: false };
    const third = renderWithProviders(<ProjectContextView repoId="r1" />);
    expect(screen.getByText("No project documents found")).toBeInTheDocument();
    expect(screen.getByText(/\*\*\/\{specs,docs,insights\}\/\*\*\/\*\.md\)/)).toBeInTheDocument();
    third.unmount();

    h.state = { data: listing({ cloning: true, documents: [] }), isLoading: false, isError: false, isFetching: false };
    const fourth = renderWithProviders(<ProjectContextView repoId="r1" />);
    expect(screen.getByText("This repository is still being cloned")).toBeInTheDocument();
    fourth.unmount();

    h.state = { data: listing({ truncated: true }), isLoading: false, isError: false, isFetching: false };
    renderWithProviders(<ProjectContextView repoId="r1" />);
    expect(screen.getByText(/Showing the first 1000 documents/)).toBeInTheDocument();
  });
});
