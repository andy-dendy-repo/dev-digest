import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen } from "@testing-library/react";
import type { PrBriefResponse } from "@devdigest/shared";
import { renderWithProviders, messages } from "@/test/render";
import { bt } from "@/test/brief-messages";
import { briefRecord, briefResponse, inputsWith } from "@/test/brief-fixtures";
import { PrProvider } from "../pr-context";
import { finding, review } from "../test-fixtures";

const h = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock("@/lib/api", async (orig) => {
  const actual = await orig<typeof import("@/lib/api")>();
  return { ...actual, api: { ...actual.api, get: h.get, post: h.post } };
});

import { ApiError } from "@/lib/api";
import { PrBriefSection } from "./PrBriefSection";

const prReview = messages.prReview as unknown as { verdict: { comment: string; prScore: string } };

function renderSection(reviews = [] as ReturnType<typeof review>[]) {
  return renderWithProviders(
    <PrProvider value={{ prId: "pr-1", repoId: "repo-1", repoFullName: "acme/api", headSha: "abc123" }}>
      <PrBriefSection prId="pr-1" reviews={reviews} />
    </PrProvider>,
  );
}

function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

const failure = (status: number, reason?: string) =>
  new ApiError("failed", status, "brief_generation_failed", reason ? { reason } : undefined);

beforeEach(() => {
  vi.clearAllMocks();
});

describe("PrBriefSection", () => {
  it("none → Generate → one POST, buttons disabled with a polite 'Generating brief…' status → summary shown", async () => {
    h.get.mockResolvedValue(briefResponse("none", null));
    const post = deferred<PrBriefResponse>();
    h.post.mockReturnValue(post.promise);
    const brief = briefRecord();
    const { user } = renderSection();

    expect(await screen.findByText(new RegExp(bt("section.label"), "i"))).toBeInTheDocument();
    expect(screen.getByText(bt("empty.text"))).toBeInTheDocument();
    expect(h.post).not.toHaveBeenCalled();

    const generate = screen.getByRole("button", { name: bt("empty.generate") });
    await user.click(generate);
    await user.click(generate); // a second click must not start a second request

    expect(h.post).toHaveBeenCalledTimes(1);
    expect(h.post.mock.calls[0]![0]).toBe("/pulls/pr-1/brief");
    // ToastProvider also mounts a (empty) role="status" region, so pick ours by its text.
    const status = screen
      .getAllByRole("status")
      .find((el) => el.textContent?.includes(bt("section.generating")));
    expect(status).toBeDefined();
    expect(status!).toHaveAttribute("aria-live", "polite");
    expect(screen.getByRole("button", { name: bt("empty.generate") })).toBeDisabled();

    post.resolve(briefResponse("ready", brief));
    expect(await screen.findByText(brief.summary)).toBeInTheDocument();
    expect(h.post).toHaveBeenCalledTimes(1);
  });

  it("ready brief: summary, 'Generated without' line, verdict pill, score and cost — and no POST on mount", async () => {
    const brief = briefRecord({
      summary: "Adds *per-key* limits <b>now</b>.",
      inputs: inputsWith({ intent: { status: "missing", reason: "not_derived" } }),
    });
    h.get.mockResolvedValue(briefResponse("ready", brief));
    renderSection([review({ id: "r1", verdict: "comment", score: 80, findings: [finding({ id: "f1" })] })]);

    expect(await screen.findByText("Adds *per-key* limits <b>now</b>.")).toBeInTheDocument();
    expect(screen.getByText(new RegExp(`${bt("input.intent")}.*${bt("reason.not_derived")}`))).toBeInTheDocument();
    expect(screen.getByText(prReview.verdict.comment)).toBeInTheDocument();
    expect(screen.getByText(prReview.verdict.prScore)).toBeInTheDocument();
    expect(screen.getByTitle(/^Run cost/)).toHaveTextContent("$0.014 · 8.2K→1.3K");
    expect(screen.getByRole("button", { name: bt("banner.refresh") })).toBeEnabled();
    expect(screen.queryByText(bt("banner.outdated"))).not.toBeInTheDocument();
    expect(h.post).not.toHaveBeenCalled();
  });

  it("an unknown cost shows tokens only, and a PR without reviews has no score ring", async () => {
    h.get.mockResolvedValue(briefResponse("ready", briefRecord({ cost_usd: null })));
    renderSection([]);

    expect(await screen.findByText(/8\.2K→1\.3K/)).toBeInTheDocument();
    expect(screen.queryByText(/\$/)).not.toBeInTheDocument();
    expect(screen.queryByText(prReview.verdict.prScore)).not.toBeInTheDocument();
    expect(screen.queryByText(prReview.verdict.comment)).not.toBeInTheDocument();
  });

  it("stale: Outdated line + Regenerate; a failed regeneration keeps the stale summary and shows the error inline", async () => {
    const brief = briefRecord();
    h.get.mockResolvedValue(briefResponse("stale", brief));
    h.post.mockRejectedValue(failure(502, "invalid_output"));
    const { user } = renderSection();

    expect(await screen.findByText(bt("banner.outdated"))).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: bt("banner.regenerate") }));

    expect(await screen.findByText(bt("error.invalid_output"))).toBeInTheDocument();
    expect(h.post).toHaveBeenCalledTimes(1);
    expect(screen.getByText(brief.summary)).toBeInTheDocument();
    expect(screen.getByText(bt("banner.outdated"))).toBeInTheDocument();
  });

  it("failed generation without a brief: reason message, Settings link for a missing key, Retry posts again; 429 shows the rate-limit text", async () => {
    h.get.mockResolvedValue(briefResponse("none", null));
    h.post.mockRejectedValue(failure(409, "no_provider_key"));
    const first = renderSection();

    await first.user.click(await screen.findByRole("button", { name: bt("empty.generate") }));
    const settings = await screen.findAllByRole("link");
    expect(settings.some((a) => a.getAttribute("href")?.startsWith("/settings"))).toBe(true);

    await first.user.click(await screen.findByRole("button", { name: bt("retry") }));
    expect(h.post).toHaveBeenCalledTimes(2);
    first.unmount();

    h.post.mockReset();
    h.post.mockRejectedValue(new ApiError("Too Many Requests", 429, "rate_limited"));
    const second = renderSection();
    await second.user.click(await screen.findByRole("button", { name: bt("empty.generate") }));
    expect(await screen.findByText(bt("error.rateLimited"))).toBeInTheDocument();
    expect(screen.getByRole("button", { name: bt("retry") })).toBeInTheDocument();
  });

  it("a failed GET shows 'Couldn't load the brief.' with a Retry that refetches", async () => {
    h.get.mockRejectedValueOnce(new ApiError("Internal error", 500, "internal"));
    h.get.mockResolvedValue(briefResponse("none", null));
    const { user } = renderSection();

    expect(await screen.findByText(bt("error.loadFailed"))).toBeInTheDocument();
    expect(h.post).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: bt("retry") }));

    expect(await screen.findByText(bt("empty.text"))).toBeInTheDocument();
    expect(h.get).toHaveBeenCalledTimes(2);
  });
});
