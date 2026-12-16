import { describe, it, expect, vi } from "vitest";
import { screen } from "@testing-library/react";
import { renderWithProviders } from "@/test/render";
import { ContextDocumentPreview } from "./ContextDocumentPreview";

const h = vi.hoisted(() => ({ content: "", notFound: false }));
vi.mock("@/lib/api", async (orig) => {
  const actual = await orig<typeof import("@/lib/api")>();
  return {
    ...actual,
    api: {
      get: vi.fn(async () => {
        if (h.notFound) throw new actual.ApiError("not found", 404);
        return { path: "docs/a.md", type: "docs", tokens: 5, content: h.content, used_by_agents: 0 };
      }),
    },
  };
});

describe("ContextDocumentPreview", () => {
  it("renders markdown and keeps script tags, remote images and javascript: links inert", async () => {
    h.notFound = false;
    h.content = [
      "# Heading",
      "<script>window.pwned = 1</script>",
      "![tracker](https://evil.example/x.png)",
      "[click](javascript:alert(1))",
    ].join("\n\n");
    const { container } = renderWithProviders(<ContextDocumentPreview repoId="r1" path="docs/a.md" />);

    expect(await screen.findByRole("heading", { name: "Heading" })).toBeInTheDocument();
    expect(container.querySelector("script")).toBeNull();
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector('a[href^="javascript:"]')).toBeNull();
  });

  it("says the document is unavailable on a 404", async () => {
    h.notFound = true;
    renderWithProviders(<ContextDocumentPreview repoId="r1" path="docs/gone.md" />);

    expect(await screen.findByText(/This document is unavailable/)).toBeInTheDocument();
  });
});
