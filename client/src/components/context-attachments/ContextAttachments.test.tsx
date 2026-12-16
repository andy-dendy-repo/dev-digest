import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { ProjectContextDocument, ProjectContextListing } from "@devdigest/shared";
import { renderWithProviders } from "@/test/render";
import { ContextAttachments } from "./ContextAttachments";

const h = vi.hoisted(() => ({
  repoId: "r1" as string | null,
  saved: [] as string[],
  puts: [] as { url: string; body: { paths: string[] } }[],
  failPut: false,
  listing: null as unknown,
  gets: [] as string[],
}));

vi.mock("@/lib/repo-context", () => ({ useActiveRepo: () => ({ repoId: h.repoId }) }));
vi.mock("@/lib/api", () => ({
  api: {
    get: vi.fn(async (url: string) => {
      h.gets.push(url);
      if (url.endsWith("/context") && url.startsWith("/repos/")) return h.listing;
      if (url.includes("/context/document")) {
        return { path: "specs/a.md", type: "specs", tokens: 10, content: "# Title\n\n<script>alert(1)</script>", used_by_agents: 0 };
      }
      return { paths: h.saved };
    }),
    put: vi.fn(async (url: string, body: { paths: string[] }) => {
      h.puts.push({ url, body });
      if (h.failPut) throw new Error("boom");
      h.saved = body.paths;
      return { paths: body.paths };
    }),
  },
}));

const doc = (path: string, type: ProjectContextDocument["type"], tokens: number | null): ProjectContextDocument => ({
  path,
  type,
  tokens,
  size_bytes: 10,
  used_by_agents: 0,
});
const listing = (over: Partial<ProjectContextListing> = {}): ProjectContextListing => ({
  roots: ["**/{specs,docs,insights}/**/*.md"],
  scanned_at: "2026-12-09T10:00:00.000Z",
  cloning: false,
  files_total: 3,
  tokens_total: 60,
  truncated: false,
  documents: [doc("specs/a.md", "specs", 10), doc("docs/b.md", "docs", 20), doc("insights/c.md", "insights", 30)],
  ...over,
});

const box = (path: string) => screen.getByRole("checkbox", { name: `Attach ${path}` });
const rowNames = () => screen.getAllByRole("checkbox").map((c) => c.closest("li")?.textContent ?? "");

beforeEach(() => {
  h.repoId = "r1";
  h.saved = [];
  h.puts = [];
  h.gets = [];
  h.failPut = false;
  h.listing = listing();
});

describe("ContextAttachments", () => {
  it("attaches, detaches and reorders documents, and keeps the badge and the token footer current", async () => {
    const { user } = renderWithProviders(<ContextAttachments kind="agent" ownerId="a1" />);

    expect(await screen.findByText("0 of 3 attached")).toBeInTheDocument();
    expect(screen.getByText("≈ 0 tokens")).toBeInTheDocument();
    expect(screen.getByText(/Injected as an untrusted block \(## Project context\)/)).toBeInTheDocument();

    await user.click(box("specs/a.md"));
    await user.click(box("docs/b.md"));
    expect(await screen.findByText("2 of 3 attached")).toBeInTheDocument();
    expect(screen.getByText("≈ 30 tokens")).toBeInTheDocument();
    await waitFor(() => expect(h.saved).toEqual(["specs/a.md", "docs/b.md"]));
    expect(h.puts[0]!.url).toBe("/agents/a1/context");

    // Alt+ArrowDown on the first attached row's handle moves it below the second.
    const handle = screen.getByRole("button", { name: "Reorder specs/a.md" });
    handle.focus();
    await user.keyboard("{Alt>}{ArrowDown}{/Alt}");
    await waitFor(() => expect(h.saved).toEqual(["docs/b.md", "specs/a.md"]));
    expect(rowNames()[0]).toContain("b.md");

    await user.click(box("docs/b.md"));
    expect(await screen.findByText("1 of 3 attached")).toBeInTheDocument();
    await waitFor(() => expect(h.saved).toEqual(["specs/a.md"]));
    expect(screen.getByText("≈ 10 tokens")).toBeInTheDocument();
  });

  it("filters rows and disables the reorder handle while filtering", async () => {
    h.saved = ["specs/a.md", "docs/b.md"];
    const { user } = renderWithProviders(<ContextAttachments kind="agent" ownerId="a1" />);
    await screen.findByText("2 of 3 attached");

    await user.type(screen.getByRole("textbox", { name: "Filter documents…" }), "INSIGHTS");
    expect(screen.getByRole("checkbox", { name: "Attach insights/c.md" })).toBeInTheDocument();
    expect(screen.queryByRole("checkbox", { name: "Attach specs/a.md" })).not.toBeInTheDocument();

    await user.clear(screen.getByRole("textbox", { name: "Filter documents…" }));
    await user.type(screen.getByRole("textbox", { name: "Filter documents…" }), "docs");
    expect(screen.getByRole("button", { name: "Reorder docs/b.md" })).toBeDisabled();
    await user.type(screen.getByRole("textbox", { name: "Filter documents…" }), "zzz");
    expect(screen.getByText("No documents match the filter.")).toBeInTheDocument();
  });

  it("ignores Alt+Arrow reordering while a filter is active (AC-26)", async () => {
    h.saved = ["specs/a.md", "docs/b.md"];
    const { user } = renderWithProviders(<ContextAttachments kind="agent" ownerId="a1" />);
    await screen.findByText("2 of 3 attached");

    await user.type(screen.getByRole("textbox", { name: "Filter documents…" }), "docs");
    const handle = screen.getByRole("button", { name: "Reorder docs/b.md" });
    expect(handle).toBeDisabled();

    // A disabled button never receives focus, so a real key press cannot reach it;
    // dispatch the keydown directly to prove the handler itself refuses to reorder.
    fireEvent.keyDown(handle, { key: "ArrowUp", altKey: true });

    expect(h.puts).toEqual([]);
    expect(h.saved).toEqual(["specs/a.md", "docs/b.md"]);

    // Dropping a row onto another while filtering is refused too (".md" keeps every row visible).
    await user.clear(screen.getByRole("textbox", { name: "Filter documents…" }));
    await user.type(screen.getByRole("textbox", { name: "Filter documents…" }), ".md");
    const [first, second] = screen.getAllByRole("checkbox").map((c) => c.closest("li")!);
    fireEvent.dragStart(second!);
    fireEvent.dragOver(first!);
    fireEvent.drop(first!);
    expect(h.puts).toEqual([]);

    // Clearing the filter makes the same gesture work again.
    await user.clear(screen.getByRole("textbox", { name: "Filter documents…" }));
    fireEvent.keyDown(screen.getByRole("button", { name: "Reorder docs/b.md" }), { key: "ArrowUp", altKey: true });
    await waitFor(() => expect(h.saved).toEqual(["docs/b.md", "specs/a.md"]));
  });

  it("shows a missing attached row in its position, and clearing it saves without it", async () => {
    h.saved = ["gone/x.md", "specs/a.md"];
    const { user } = renderWithProviders(<ContextAttachments kind="agent" ownerId="a1" />);

    expect(await screen.findByText("2 of 4 attached")).toBeInTheDocument();
    const first = screen.getAllByRole("checkbox")[0]!.closest("li")!;
    expect(within(first).getByText("x.md")).toBeInTheDocument();
    expect(within(first).getByText("missing")).toBeInTheDocument();
    expect(screen.getByText("≈ 10 tokens")).toBeInTheDocument();

    await user.click(box("gone/x.md"));
    await waitFor(() => expect(h.saved).toEqual(["specs/a.md"]));
  });

  it("shows an alert and goes back to the saved list when the save fails", async () => {
    h.failPut = true;
    h.saved = ["specs/a.md"];
    const { user } = renderWithProviders(<ContextAttachments kind="skill" ownerId="s1" />);
    await screen.findByText("1 of 3 attached");

    await user.click(box("docs/b.md"));
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn’t save");
    await waitFor(() => expect(screen.getByText("1 of 3 attached")).toBeInTheDocument());
    expect(h.puts[0]!.url).toBe("/skills/s1/context");
  });

  it("asks for a repository and issues no request when none is active (AC-38)", () => {
    h.repoId = null;
    renderWithProviders(<ContextAttachments kind="agent" ownerId="a1" />);

    expect(screen.getByText(/Select a repository/)).toBeInTheDocument();
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
    expect(h.gets).toEqual([]);
    expect(h.puts).toEqual([]);
  });

  it("shows the cap notice for a truncated listing without marking unlisted rows missing (AC-69)", async () => {
    h.listing = listing({ truncated: true });
    h.saved = ["far/away.md"];
    renderWithProviders(<ContextAttachments kind="agent" ownerId="a1" />);

    expect(await screen.findByText(/more documents than the listing shows/)).toBeInTheDocument();
    expect(screen.queryByText("missing")).not.toBeInTheDocument();
  });

  it("opens a Preview modal with the document", async () => {
    const { user } = renderWithProviders(<ContextAttachments kind="agent" ownerId="a1" />);
    await screen.findByText("0 of 3 attached");

    await user.click(screen.getByRole("button", { name: "Preview specs/a.md" }));
    const dialog = await screen.findByRole("dialog");
    expect(await within(dialog).findByRole("heading", { name: "Title" })).toBeInTheDocument();
  });
});
