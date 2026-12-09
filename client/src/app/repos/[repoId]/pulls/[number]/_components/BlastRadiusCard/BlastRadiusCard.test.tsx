import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, within } from "@testing-library/react";
import type { BlastRadiusResponse, PrHistoryResponse } from "@devdigest/shared";
import { renderWithProviders } from "@/test/render";
import { PrProvider } from "../pr-context";
import { blastFixture } from "./test-fixtures";

const h = vi.hoisted(() => ({
  data: undefined as unknown,
  isError: false,
  refetch: vi.fn(),
  resync: vi.fn(),
  history: undefined as unknown,
  historyError: false,
  historyRefetch: vi.fn(),
}));
vi.mock("@/lib/hooks/blast", () => ({
  usePrBlast: () => ({ data: h.data, isError: h.isError, refetch: h.refetch }),
  // Like the real hook, nothing is fetched (no data, no error) until the block is open.
  usePrHistory: (_id: string, open: boolean) => ({
    data: open && !h.historyError ? h.history : undefined,
    isLoading: false,
    isError: open && h.historyError,
    refetch: h.historyRefetch,
  }),
}));
vi.mock("@/lib/hooks/repo-intel", () => ({
  useResyncRepoIntel: () => ({ mutate: h.resync, isPending: false }),
}));

import { BlastRadiusCard } from "./BlastRadiusCard";

function renderCard(data: BlastRadiusResponse | undefined) {
  h.data = data;
  return renderWithProviders(
    <PrProvider value={{ prId: "pr-1", repoId: "repo-1", repoFullName: "acme/api", headSha: "head222" }}>
      <BlastRadiusCard />
    </PrProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  h.isError = false;
  h.history = undefined;
  h.historyError = false;
});

describe("BlastRadiusCard", () => {
  it("shows the counts, expands the first symbol with pinned links and chips, collapses, and switches to the graph", async () => {
    const { user } = renderCard(blastFixture());
    const region = screen.getByRole("region", { name: "Blast radius" });

    const stats = within(region).getByRole("list", { name: "Blast radius summary" });
    expect(stats).toHaveTextContent("3 symbols");
    expect(stats).toHaveTextContent("3 callers");
    expect(stats).toHaveTextContent("2 endpoints");
    expect(stats).toHaveTextContent("1 cron");

    const link = screen.getByRole("link", { name: "src/api/public/index.ts:23" });
    expect(link).toHaveAttribute("href", "https://github.com/acme/api/blob/idx111/src/api/public/index.ts#L23");
    expect(link).toHaveAttribute("target", "_blank");
    expect(screen.getAllByText("publicList").length).toBeGreaterThan(0);

    const endpoints = screen.getByRole("group", { name: "Endpoints" });
    expect(within(endpoints).getByText("GET /api/public/items")).toBeInTheDocument();
    const crons = screen.getByRole("group", { name: "Crons" });
    expect(within(crons).getByText("reset-rate-buckets (hourly)")).toBeInTheDocument();
    expect(screen.getByText("1 changed symbol without callers")).toBeInTheDocument();

    const first = screen.getByRole("button", { name: /rateLimit\(\)/ });
    expect(first).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("button", { name: /keyFor\(\)/ })).toHaveAttribute("aria-expanded", "false");
    await user.click(first);
    expect(screen.queryByRole("link", { name: "src/api/public/index.ts:23" })).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Graph" }));
    expect(screen.getByRole("button", { name: "Graph" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("img", { name: "Blast radius graph" })).toBeInTheDocument();
    expect(screen.getByText("changed symbol")).toBeInTheDocument();
    expect(screen.getByText("endpoints affected")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /rateLimit\(\)/ })).not.toBeInTheDocument();
  });

  it("with no callers and a degraded index shows the reason and Resync, then confirms it started", async () => {
    const { user, unmount } = renderCard(
      blastFixture({ downstream: [], degraded: true, reason: "no_data", indexed_sha: null }),
    );
    expect(screen.getByText("3 changed symbols, no downstream callers found.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /\(\)/ })).not.toBeInTheDocument();
    expect(screen.getByText("Incomplete")).toBeInTheDocument();
    expect(screen.getByText(/no index yet/)).toBeInTheDocument();

    h.resync.mockImplementation((_v: unknown, opts: { onSuccess: () => void }) => opts.onSuccess());
    await user.click(screen.getByRole("button", { name: "Resync index" }));
    expect(h.resync).toHaveBeenCalledTimes(1);
    expect(screen.getByText(/Resync started/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Refresh" }));
    expect(h.refetch).toHaveBeenCalledTimes(1);
    unmount();

    renderCard(blastFixture());
    expect(screen.queryByText("Incomplete")).not.toBeInTheDocument();
  });

  it("falls back to the head sha for links, and to plain text without a repo name", () => {
    const { unmount } = renderCard(blastFixture({ indexed_sha: null }));
    expect(screen.getByRole("link", { name: "src/api/public/index.ts:23" })).toHaveAttribute(
      "href",
      "https://github.com/acme/api/blob/head222/src/api/public/index.ts#L23",
    );
    unmount();

    h.data = blastFixture();
    renderWithProviders(
      <PrProvider value={{ prId: "pr-1", repoId: "repo-1", repoFullName: null, headSha: null }}>
        <BlastRadiusCard />
      </PrProvider>,
    );
    expect(screen.queryByRole("link", { name: /index\.ts/ })).not.toBeInTheDocument();
    expect(screen.getByText("src/api/public/index.ts:23")).toBeInTheDocument();
  });

  it("a failed first load shows the alert with Retry that refetches", async () => {
    h.isError = true;
    const { user } = renderCard(undefined);
    expect(screen.getByRole("alert")).toHaveTextContent("Couldn't load the blast radius");
    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(h.refetch).toHaveBeenCalledTimes(1);
  });

  it("shows prior PRs only once the block is opened", async () => {
    const history: PrHistoryResponse = {
      history: [
        { pr_number: 31, title: "Tighten limiter", merged_at: "2026-11-02T10:00:00Z", author: "dana", files_overlap: ["a.ts", "b.ts"], notes: "" },
      ],
      unavailable_reason: null,
    };
    h.history = history;
    const { user } = renderCard(blastFixture());
    const header = screen.getByRole("button", { name: /Prior PRs touching these files/ });
    expect(header).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("link", { name: "#31 Tighten limiter" })).not.toBeInTheDocument();

    await user.click(header);
    expect(header).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("link", { name: "#31 Tighten limiter" })).toHaveAttribute("href", "https://github.com/acme/api/pull/31");
    expect(screen.getByText("dana")).toBeInTheDocument();
    expect(screen.getByText("2 shared files")).toBeInTheDocument();
  });

  it("explains why prior PRs are unavailable, and offers a retry when they fail to load", async () => {
    h.history = { history: [], unavailable_reason: "github_unavailable" } satisfies PrHistoryResponse;
    const { user, unmount } = renderCard(blastFixture());
    await user.click(screen.getByRole("button", { name: /Prior PRs touching these files/ }));
    expect(screen.getByText(/GitHub isn't connected/)).toBeInTheDocument();
    unmount();

    h.historyError = true;
    const second = renderCard(blastFixture());
    await second.user.click(screen.getByRole("button", { name: /Prior PRs touching these files/ }));
    expect(screen.getByRole("alert")).toHaveTextContent("Couldn't load prior PRs.");
    await second.user.click(within(screen.getByRole("alert")).getByRole("button", { name: "Retry" }));
    expect(h.historyRefetch).toHaveBeenCalledTimes(1);
  });
});
