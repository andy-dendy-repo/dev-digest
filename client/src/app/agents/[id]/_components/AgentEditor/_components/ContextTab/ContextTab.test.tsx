import { describe, it, expect, vi } from "vitest";
import { screen } from "@testing-library/react";
import type { Agent } from "@devdigest/shared";
import { renderWithProviders } from "@/test/render";
import { ContextTab } from "./ContextTab";

vi.mock("@/lib/repo-context", () => ({ useActiveRepo: () => ({ repoId: "r1" }) }));
vi.mock("@/lib/api", () => ({
  api: {
    get: vi.fn(async (url: string) =>
      url === "/repos/r1/context"
        ? {
            roots: ["**/{specs,docs,insights}/**/*.md"],
            scanned_at: "2026-12-09T10:00:00.000Z",
            cloning: false,
            files_total: 2,
            tokens_total: 30,
            truncated: false,
            documents: [
              { path: "specs/auth.md", type: "specs", tokens: 10, size_bytes: 5, used_by_agents: 1 },
              { path: "docs/api.md", type: "docs", tokens: 20, size_bytes: 5, used_by_agents: 0 },
            ],
          }
        : { paths: ["docs/api.md"] },
    ),
    put: vi.fn(),
  },
}));

describe("agent ContextTab", () => {
  it("lists the repository's documents with the agent's attached one first", async () => {
    renderWithProviders(<ContextTab agent={{ id: "a1", name: "Reviewer" } as Agent} />);

    expect(await screen.findByText("1 of 2 attached")).toBeInTheDocument();
    const boxes = screen.getAllByRole("checkbox");
    expect(boxes[0]).toHaveAccessibleName("Attach docs/api.md");
    expect(boxes[0]).toHaveAttribute("aria-checked", "true");
    expect(boxes[1]).toHaveAttribute("aria-checked", "false");
  });
});
