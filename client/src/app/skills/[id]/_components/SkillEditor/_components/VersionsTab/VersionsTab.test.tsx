import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, within } from "@testing-library/react";
import type { Skill, SkillVersion } from "@devdigest/shared";
import { renderWithProviders } from "@/test/render";

const SKILL: Skill = {
  id: "s1",
  name: "pr-quality-rubric",
  description: "Rubric for overall PR quality.",
  type: "rubric",
  source: "manual",
  body: "# Rubric\nCorrectness first.\nTests second.",
  enabled: true,
  version: 3,
};

const VERSIONS: SkillVersion[] = [
  { version: 3, body: "# Rubric\nCorrectness first.\nTests second.", created_at: "2026-11-28T10:00:00Z", token_count: 30 },
  { version: 2, body: "# Rubric\nCorrectness first.", created_at: "2026-11-27T10:00:00Z", token_count: 20 },
  { version: 1, body: "# Rubric", created_at: "2026-11-26T10:00:00Z", token_count: 10 },
];

const h = vi.hoisted(() => ({ restore: vi.fn() }));

vi.mock("@/lib/hooks/skills", () => ({
  useSkillVersions: () => ({ data: VERSIONS, isLoading: false, isError: false, refetch: vi.fn() }),
  useRestoreSkillVersion: () => ({ mutate: h.restore, isPending: false }),
}));

import { VersionsTab } from "./VersionsTab";

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(window, "confirm").mockReturnValue(true);
});

describe("VersionsTab", () => {
  it("lists versions newest first, marks the current one and opens it with its changes", () => {
    renderWithProviders(<VersionsTab skill={SKILL} dirty={false} />);
    const rows = within(screen.getByRole("navigation", { name: "Versions" })).getAllByRole("button");
    expect(rows.map((r) => r.textContent)).toEqual([
      expect.stringMatching(/^v3current\+1−0/),
      expect.stringMatching(/^v2\+1−0/),
      expect.stringMatching(/^v1\+1−0/),
    ]);
    expect(rows[0]).toHaveAttribute("aria-current", "true");
    expect(screen.getByText("Compared with v2")).toBeInTheDocument();
    expect(screen.getByText("Tests second.")).toBeInTheDocument();
    // The current text cannot be restored onto itself.
    expect(screen.getByRole("button", { name: "Restore v3" })).toBeDisabled();
  });

  it("restores an older version after confirmation, warning about unsaved edits", async () => {
    const { user } = renderWithProviders(<VersionsTab skill={SKILL} dirty />);
    await user.click(screen.getByRole("button", { name: /^v1/ }));
    expect(screen.getByText("First version: every line is new.")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Restore v1" }));
    expect(window.confirm).toHaveBeenCalledWith(expect.stringContaining("saved as v4"));
    expect(window.confirm).toHaveBeenCalledWith(expect.stringContaining("Unsaved edits"));
    expect(h.restore).toHaveBeenCalledWith({ id: "s1", version: 1 }, expect.anything());
  });

  it("does nothing when the restore is not confirmed; shows the full text", async () => {
    vi.mocked(window.confirm).mockReturnValue(false);
    const { user } = renderWithProviders(<VersionsTab skill={SKILL} dirty={false} />);
    await user.click(screen.getByRole("button", { name: /^v2/ }));
    await user.click(screen.getByRole("button", { name: "Restore v2" }));
    expect(h.restore).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: /Full text/ }));
    expect(screen.getByText(/# Rubric\s+Correctness first\./)).toBeInTheDocument();
  });
});
