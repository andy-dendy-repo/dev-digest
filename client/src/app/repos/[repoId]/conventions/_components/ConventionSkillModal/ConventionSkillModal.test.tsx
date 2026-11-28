import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen } from "@testing-library/react";
import { renderWithProviders } from "@/test/render";

const h = vi.hoisted(() => ({ create: vi.fn() }));

vi.mock("@/lib/hooks/conventions", () => ({
  useConventionSkillDraft: () => ({
    data: {
      name: "payments-api-conventions",
      description: "Use when reviewing payments-api: flag changes that break its 2 house conventions.",
      type: "convention",
      body: "# payments-api-conventions\n\n## async-await\nAlways use async/await.",
      convention_ids: ["c1", "c3"],
    },
    isError: false,
  }),
  useCreateConventionSkill: () => ({ mutate: h.create, isPending: false, isError: false }),
}));

import { ConventionSkillModal } from "./ConventionSkillModal";

beforeEach(() => vi.clearAllMocks());

describe("ConventionSkillModal", () => {
  it("opens prefilled from the accepted conventions; everything is editable before saving", async () => {
    const { user } = renderWithProviders(
      <ConventionSkillModal repoId="r1" repoName="payments-api" onClose={vi.fn()} onCreated={vi.fn()} />,
    );
    expect(screen.getByText("Create skill from conventions")).toBeInTheDocument();
    expect(screen.getByText("2 accepted conventions")).toBeInTheDocument();
    const name = screen.getByRole("textbox", { name: "Name" });
    expect(name).toHaveValue("payments-api-conventions");
    expect(screen.getByRole("textbox", { name: "Skill body" })).toHaveValue(
      "# payments-api-conventions\n\n## async-await\nAlways use async/await.",
    );
    expect(screen.getByText("payments-api-conventions.md")).toBeInTheDocument();

    await user.clear(name);
    await user.type(name, "payments-house-rules");
    await user.type(screen.getByRole("textbox", { name: "Skill body" }), "\nNever use .then().");
    await user.click(screen.getByRole("switch"));
    await user.click(screen.getByRole("button", { name: "Create skill" }));

    expect(h.create).toHaveBeenCalledWith(
      {
        name: "payments-house-rules",
        description: "Use when reviewing payments-api: flag changes that break its 2 house conventions.",
        type: "convention",
        body: "# payments-api-conventions\n\n## async-await\nAlways use async/await.\nNever use .then().",
        enabled: false,
        convention_ids: ["c1", "c3"],
      },
      expect.anything(),
    );
  });

  it("Cancel closes without saving", async () => {
    const onClose = vi.fn();
    const { user } = renderWithProviders(
      <ConventionSkillModal repoId="r1" repoName="payments-api" onClose={onClose} onCreated={vi.fn()} />,
    );
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onClose).toHaveBeenCalled();
    expect(h.create).not.toHaveBeenCalled();
  });
});
