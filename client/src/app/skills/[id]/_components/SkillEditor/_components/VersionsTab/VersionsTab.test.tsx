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

type VersionsResult = { data?: SkillVersion[]; isLoading: boolean; isError: boolean; refetch: () => void };

const h = vi.hoisted(() => ({
  restore: vi.fn(),
  refetch: vi.fn(),
  versions: undefined as unknown as VersionsResult,
}));

vi.mock("@/lib/hooks/skills", () => ({
  useSkillVersions: () => h.versions,
  useRestoreSkillVersion: () => ({
    // Resolve like the server: the restored text comes back as the next version.
    mutate: (vars: { id: string; version: number }, opts?: { onSuccess?: (s: Skill) => void }) => {
      h.restore(vars);
      opts?.onSuccess?.({ ...SKILL, version: 4 });
    },
    isPending: false,
  }),
}));

import { VersionsTab } from "./VersionsTab";

beforeEach(() => {
  vi.clearAllMocks();
  h.versions = { data: VERSIONS, isLoading: false, isError: false, refetch: h.refetch };
  vi.spyOn(window, "confirm").mockReturnValue(true);
});

describe("VersionsTab", () => {
  it("lists versions newest first, marks the current one and opens it with its changes", () => {
    renderWithProviders(<VersionsTab skill={SKILL} dirty={false} />);
    const rows = within(screen.getByRole("navigation", { name: "Versions" })).getAllByRole("button");
    expect(rows).toHaveLength(3);
    expect(within(rows[0]!).getByText("v3")).toBeInTheDocument();
    expect(within(rows[0]!).getByText("current")).toBeInTheDocument();
    expect(within(rows[0]!).getByText("30 tokens")).toBeInTheDocument();
    expect(within(rows[1]!).queryByText("current")).not.toBeInTheDocument();
    expect(rows[0]).toHaveAttribute("aria-current", "true");

    expect(screen.getByText("Compared with v2")).toBeInTheDocument();
    expect(screen.getByText("Tests second.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Changes/ })).toHaveAttribute("aria-pressed", "true");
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
    expect(h.restore).toHaveBeenCalledWith({ id: "s1", version: 1 });
    expect(await screen.findByText("Restored v1 as v4")).toBeInTheDocument();
  });

  it("does nothing when the restore is not confirmed; shows the full text", async () => {
    vi.mocked(window.confirm).mockReturnValue(false);
    const { user } = renderWithProviders(<VersionsTab skill={SKILL} dirty={false} />);
    await user.click(screen.getByRole("button", { name: /^v2/ }));
    await user.click(screen.getByRole("button", { name: "Restore v2" }));
    expect(h.restore).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: /Full text/ }));
    expect(screen.getByRole("button", { name: /Full text/ })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText(/# Rubric\s+Correctness first\./)).toBeInTheDocument();
  });

  it("shows an error with Retry when the versions cannot be loaded", async () => {
    h.versions = { data: undefined, isLoading: false, isError: true, refetch: h.refetch };
    const { user } = renderWithProviders(<VersionsTab skill={SKILL} dirty={false} />);
    expect(screen.getByText("Could not load the versions of this skill.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /Retry/ }));
    expect(h.refetch).toHaveBeenCalled();
  });
});
