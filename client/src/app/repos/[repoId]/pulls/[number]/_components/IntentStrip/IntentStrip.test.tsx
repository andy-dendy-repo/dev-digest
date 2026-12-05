import { describe, it, expect, vi } from "vitest";
import { screen } from "@testing-library/react";
import { renderWithProviders } from "@/test/render";
import { PrProvider } from "../pr-context";
import { intentRecord } from "../test-fixtures";

const nav = vi.hoisted(() => ({ search: "tab=findings&run=r1&q=a%20b" }));
vi.mock("next/navigation", () => ({
  usePathname: () => "/repos/r/pulls/7",
  useSearchParams: () => new URLSearchParams(nav.search),
}));
vi.mock("@/lib/hooks/intent", () => ({
  usePrIntent: () => ({ data: { status: "ready", intent: intentRecord() } }),
}));

import { IntentStrip } from "./IntentStrip";

describe("IntentStrip", () => {
  it("Details link switches to the overview tab and keeps the other search params", () => {
    renderWithProviders(
      <PrProvider value={{ prId: "pr-1", repoId: "repo-1", repoFullName: "acme/api", headSha: "abc123" }}>
        <IntentStrip />
      </PrProvider>,
    );
    const href = screen.getByRole("link", { name: "Details" }).getAttribute("href")!;
    const url = new URL(href, "http://x");
    expect(url.pathname).toBe("/repos/r/pulls/7");
    expect(url.searchParams.get("tab")).toBe("overview");
    expect(url.searchParams.getAll("tab")).toHaveLength(1);
    expect(url.searchParams.get("run")).toBe("r1");
    expect(url.searchParams.get("q")).toBe("a b");
  });
});
