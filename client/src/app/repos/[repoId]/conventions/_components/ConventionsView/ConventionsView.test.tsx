import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, within } from "@testing-library/react";
import type { ConventionCandidate } from "@devdigest/shared";
import { renderWithProviders } from "@/test/render";
import { ApiError } from "@/lib/api";

const h = vi.hoisted(() => ({
  list: { candidates: [] as unknown[], last_scan_at: null as string | null },
  extract: { mutate: vi.fn(), isPending: false, isError: false, isSuccess: false, error: null as unknown, data: undefined as unknown },
  update: vi.fn(),
  bulk: vi.fn(),
}));

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }) }));
vi.mock("@/components/app-shell", () => ({
  AppShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock("@/lib/repo-context", () => {
  const repo = { id: "r1", name: "payments-api", full_name: "acme/payments-api", default_branch: "main" };
  return {
    useActiveRepo: () => ({ activeRepo: repo, repos: [repo] }),
    useRepoNotFound: () => false,
  };
});
vi.mock("@/lib/hooks/conventions", () => ({
  useConventions: () => ({ data: h.list, isLoading: false, isError: false, refetch: vi.fn() }),
  useExtractConventions: () => h.extract,
  useUpdateConvention: () => ({ mutate: h.update }),
  useBulkConventionStatus: () => ({ mutate: h.bulk, isPending: false }),
  useConventionSkillDraft: () => ({ data: undefined, isError: false }),
  useCreateConventionSkill: () => ({ mutate: vi.fn(), isPending: false, isError: false }),
}));

import { ConventionsView } from "./ConventionsView";

const candidate = (over: Partial<ConventionCandidate>): ConventionCandidate => ({
  id: "c1",
  rule: "Always use async/await instead of .then() chains",
  evidence_path: "src/api/users.ts",
  evidence_snippet: "const user = await db.users.find(id);",
  evidence_start_line: 23,
  evidence_end_line: 31,
  confidence: 0.91,
  accepted: false,
  status: "pending",
  ...over,
});

beforeEach(() => {
  vi.clearAllMocks();
  h.list = { candidates: [], last_scan_at: null };
  Object.assign(h.extract, { isPending: false, isError: false, isSuccess: false, error: null, data: undefined });
});

describe("ConventionsView", () => {
  it("shows the empty state before the first run and starts an extraction from it", async () => {
    const { user } = renderWithProviders(<ConventionsView repoId="r1" />);
    expect(screen.getByText("No conventions extracted yet")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Conventions in payments-api" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Run extraction" }));
    expect(h.extract.mutate).toHaveBeenCalledTimes(1);
  });

  it("lists candidates with evidence linking to GitHub and accepts / rejects each one", async () => {
    h.list = {
      candidates: [
        candidate({ id: "c1", status: "accepted", accepted: true }),
        candidate({ id: "c2", rule: "Redis access goes through src/lib/redis.ts", evidence_path: "src/lib/redis.ts", evidence_start_line: 1, evidence_end_line: 9, confidence: 0.85 }),
      ],
      last_scan_at: new Date().toISOString(),
    };
    const { user } = renderWithProviders(<ConventionsView repoId="r1" />);
    expect(screen.getByText("1 of 2 accepted")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "src/api/users.ts:23-31" })).toHaveAttribute(
      "href",
      "https://github.com/acme/payments-api/blob/main/src/api/users.ts#L23-L31",
    );

    const redis = screen.getByRole("article", { name: /Redis access/ });
    await user.click(within(redis).getByRole("button", { name: "Accept" }));
    expect(h.update).toHaveBeenLastCalledWith({ id: "c2", status: "accepted" });
    await user.click(within(redis).getByRole("button", { name: "Reject" }));
    expect(h.update).toHaveBeenLastCalledWith({ id: "c2", status: "rejected" });

    // Clicking an active decision undoes it.
    const asyncCard = screen.getByRole("article", { name: /async\/await/ });
    await user.click(within(asyncCard).getByRole("button", { name: "Accepted" }));
    expect(h.update).toHaveBeenLastCalledWith({ id: "c1", status: "pending" });

    await user.click(screen.getByRole("button", { name: "Deselect all" }));
    expect(h.bulk).toHaveBeenCalledWith({ ids: ["c1"], status: "pending" });
    expect(screen.getByRole("button", { name: "Create skill" })).toBeEnabled();
  });

  it("edits a rule inline", async () => {
    h.list = { candidates: [candidate({})], last_scan_at: new Date().toISOString() };
    const { user } = renderWithProviders(<ConventionsView repoId="r1" />);
    await user.click(screen.getByRole("button", { name: "Edit rule" }));
    const input = screen.getByRole("textbox", { name: "Convention rule" });
    await user.clear(input);
    await user.type(input, "Use async/await, never .then()");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(h.update).toHaveBeenCalledWith({ id: "c1", rule: "Use async/await, never .then()" });
  });

  it("cannot create a skill with nothing accepted", () => {
    h.list = { candidates: [candidate({ status: "rejected" })], last_scan_at: new Date().toISOString() };
    renderWithProviders(<ConventionsView repoId="r1" />);
    expect(screen.getByRole("button", { name: "Create skill" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Deselect all" })).toBeDisabled();
    expect(screen.getByText("0 of 1 accepted")).toBeInTheDocument();
  });

  it("shows a readable error when the extraction fails", () => {
    Object.assign(h.extract, {
      isError: true,
      error: new ApiError("The openai model (gpt-5.4) call failed: timeout", 502, "external_service_error"),
    });
    renderWithProviders(<ConventionsView repoId="r1" />);
    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("Extraction failed");
    expect(alert).toHaveTextContent("call failed: timeout");
  });
});
