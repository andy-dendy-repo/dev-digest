import { describe, it, expect, vi, beforeEach } from "vitest";
import { cleanup, screen, within } from "@testing-library/react";
import type { PrIntentResponse } from "@devdigest/shared";
import { renderWithProviders } from "@/test/render";
import { PrProvider } from "../pr-context";
import { intentRecord } from "../test-fixtures";

const h = vi.hoisted(() => ({
  response: undefined as unknown,
  mutate: vi.fn(),
  pending: false,
  isError: false,
  refetch: vi.fn(),
}));
vi.mock("@/lib/hooks/intent", () => ({
  usePrIntent: () => ({ data: h.response, isError: h.isError, refetch: h.refetch }),
  useRederiveIntent: () => ({ mutate: h.mutate, isPending: h.pending }),
}));

import { IntentCard } from "./IntentCard";

function renderCard(response: PrIntentResponse | undefined, prBody: string | null = "Adds overrides.") {
  h.response = response;
  return renderWithProviders(
    <PrProvider value={{ prId: "pr-1", repoId: "repo-1", repoFullName: "acme/api", headSha: "abc123" }}>
      <IntentCard prBody={prBody} />
    </PrProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  h.pending = false;
  h.isError = false;
});

describe("IntentCard", () => {
  it("shows the intent, scope, sources with links and missing context; goes stale and re-derives", async () => {
    const record = intentRecord();
    const { user, rerender } = renderCard({ status: "ready", intent: record });

    expect(screen.getByText(record.intent)).toBeInTheDocument();
    expect(screen.getByText("High confidence")).toBeInTheDocument();
    expect(screen.getByText("Override table")).toBeInTheDocument();
    expect(screen.getByText("Billing changes")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "specs/rate-limit.md" })).toHaveAttribute(
      "href",
      "https://github.com/acme/api/blob/abc123/specs/rate-limit.md",
    );
    expect(screen.getByRole("link", { name: "Rate limits" })).toHaveAttribute("href", "https://github.com/acme/api/issues/7");
    expect(screen.getByText("truncated")).toBeInTheDocument();
    const missing = screen.getByRole("group", { name: "Missing context" });
    expect(within(missing).getByText(/requires auth/)).toBeInTheDocument();
    expect(screen.getByText(/deepseek\/deepseek-v4-flash · derived/)).toBeInTheDocument();
    expect(screen.queryByText(/PR updated since/)).not.toBeInTheDocument();

    h.response = { status: "stale", intent: record };
    rerender(
      <PrProvider value={{ prId: "pr-1", repoId: "repo-1", repoFullName: "acme/api", headSha: "def456" }}>
        <IntentCard prBody="Adds overrides." />
      </PrProvider>,
    );
    expect(screen.getByText("PR updated since the intent was derived")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Re-derive" }));
    expect(h.mutate).toHaveBeenCalledTimes(1);
  });

  it("explains a title-only intent when there is no description and no readable source", () => {
    renderCard({ status: "ready", intent: intentRecord({ sources: [], missing_context: [] }) }, null);
    expect(
      screen.getByText("No description — intent inferred from the title and changed files"),
    ).toBeInTheDocument();
  });

  it("shows a reason message when derivation failed, with a Settings link for a missing key", async () => {
    const { user, unmount } = renderCard({ status: "failed", intent: null, reason: "no_provider_key" });
    expect(screen.getByRole("link", { name: "Settings → API keys" })).toHaveAttribute("href", "/settings/api-keys");
    await user.click(screen.getByRole("button", { name: "Re-derive" }));
    expect(h.mutate).toHaveBeenCalledTimes(1);
    unmount();

    renderCard({ status: "failed", intent: null, reason: "timeout" });
    expect(screen.getByRole("alert")).toHaveTextContent("took too long");
    expect(screen.queryByRole("link", { name: /Settings/ })).not.toBeInTheDocument();
  });

  it("shows a skeleton while deriving and no scope lists", () => {
    renderCard({ status: "deriving", intent: null });
    expect(screen.getByRole("status", { name: "Deriving intent…" })).toBeInTheDocument();
    expect(screen.queryByText("In scope")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Re-derive" })).not.toBeInTheDocument();
  });

  it("a failed first load shows the load error with Retry that refetches, and no skeleton", async () => {
    h.isError = true;
    const { user } = renderCard(undefined);

    expect(screen.getByRole("alert")).toHaveTextContent("Couldn't load the intent");
    expect(screen.queryByRole("status", { name: "Deriving intent…" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(h.refetch).toHaveBeenCalledTimes(1);
  });

  it("re-derive passes the PR id to the mutation", async () => {
    const { user } = renderCard({ status: "ready", intent: intentRecord() });
    await user.click(screen.getByRole("button", { name: "Re-derive" }));
    expect(h.mutate).toHaveBeenCalledWith("pr-1");
  });

  it("renders the optional footer inside the Intent card in every state, and nothing without one (SPEC-02 AC-3, AC-7)", () => {
    const states: PrIntentResponse[] = [
      { status: "none", intent: null },
      { status: "failed", intent: null, reason: "timeout" },
      { status: "ready", intent: intentRecord() },
    ];
    for (const response of states) {
      h.response = response;
      const withFooter = renderWithProviders(
        <PrProvider value={{ prId: "pr-1", repoId: "repo-1", repoFullName: "acme/api", headSha: "abc123" }}>
          <IntentCard prBody="Adds overrides." footer={<p>footer marker</p>} />
        </PrProvider>,
      );
      expect(within(screen.getByRole("region", { name: "Intent" })).getByText("footer marker")).toBeInTheDocument();
      withFooter.unmount();

      renderCard(response);
      expect(screen.queryByText("footer marker")).not.toBeInTheDocument();
      cleanup();
    }
  });

  it("renders a scope line the model repeated twice, without React key warnings", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      renderCard({
        status: "ready",
        intent: intentRecord({ in_scope: ["Rate limiting", "Rate limiting"], out_of_scope: ["Billing", "Billing"] }),
      });
      expect(screen.getAllByText("Rate limiting")).toHaveLength(2);
      expect(screen.getAllByText("Billing")).toHaveLength(2);
      const keyWarnings = spy.mock.calls.filter((c) => String(c[0]).includes("same key"));
      expect(keyWarnings).toHaveLength(0);
    } finally {
      spy.mockRestore();
    }
  });
});
