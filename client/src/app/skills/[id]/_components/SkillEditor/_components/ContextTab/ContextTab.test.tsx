import { describe, it, expect, vi } from "vitest";
import { screen } from "@testing-library/react";
import type { Skill } from "@devdigest/shared";
import { renderWithProviders } from "@/test/render";
import { ContextTab } from "./ContextTab";

const h = vi.hoisted(() => ({ saved: [] as string[] }));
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
        : { paths: h.saved },
    ),
    put: vi.fn(async (_url: string, body: { paths: string[] }) => {
      h.saved = body.paths;
      return body;
    }),
  },
}));

describe("skill ContextTab", () => {
  it("shows the title, the inherit note and agent count, and the Serializes-as box follows the attached order", async () => {
    const { user } = renderWithProviders(<ContextTab skill={{ id: "s1", name: "sec", agent_count: 3 } as Skill} />);

    expect(await screen.findByRole("heading", { name: "Project context to use" })).toBeInTheDocument();
    expect(screen.getByText("Any agent using this skill inherits these documents.")).toBeInTheDocument();
    expect(screen.getByText("Used by 3 agents")).toBeInTheDocument();
    const box = screen.getByLabelText("Serializes as");
    expect(box).toHaveTextContent("## Project context");

    await user.click(await screen.findByRole("checkbox", { name: "Attach specs/auth.md" }));
    await user.click(screen.getByRole("checkbox", { name: "Attach docs/api.md" }));

    expect(box.textContent).toBe("## Project context\nspecs/auth.md\ndocs/api.md");
  });
});
