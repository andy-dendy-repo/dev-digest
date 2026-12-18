import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen } from "@testing-library/react";
import type { Agent } from "@devdigest/shared";
import { renderWithProviders } from "@/test/render";

const h = vi.hoisted(() => ({
  search: new URLSearchParams(),
  replace: vi.fn(),
  push: vi.fn(),
  refetch: vi.fn(),
  update: vi.fn(),
  agent: {} as { data?: unknown; isLoading: boolean; isError: boolean; error?: unknown },
}));

vi.mock("next/navigation", () => ({
  useSearchParams: () => h.search,
  useRouter: () => ({ replace: h.replace, push: h.push }),
}));
vi.mock("@/components/app-shell", () => ({
  AppShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock("@/lib/hooks/agents", () => ({
  useAgents: () => ({ data: [AGENT, OTHER] }),
  useAgent: () => ({ ...h.agent, refetch: h.refetch }),
  useUpdateAgent: () => ({ mutate: h.update, isPending: false, isSuccess: false }),
  useDeleteAgent: () => ({ mutate: vi.fn(), isPending: false }),
  useProviderModels: () => ({ data: [{ id: "gpt-4.1", provider: "openai" }] }),
}));

vi.mock("@/lib/hooks/ci", () => ({
  useAgentCi: () => ({
    data: { installations: [], runs: [], active_repos: 0 },
    isLoading: false,
    isError: false,
    refetch: vi.fn(),
  }),
  useUpdateCi: () => ({ mutate: vi.fn(), isPending: false, isError: false, data: undefined }),
  useCiPreview: () => ({ mutate: vi.fn(), isPending: false, isError: false }),
  useExportCi: () => ({ mutate: vi.fn(), isPending: false }),
  useCiZip: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock("@/lib/hooks/repos", () => ({ useRepos: () => ({ data: [] }) }));

import { AgentDetailView } from "./AgentDetailView";

const AgentEditorPage = () => <AgentDetailView id="ag1" />;

const AGENT: Agent = {
  id: "ag1",
  name: "Security Reviewer",
  description: "Flags secrets and injection",
  provider: "openai",
  model: "gpt-4.1",
  system_prompt: "You are a security reviewer.",
  output_schema: null,
  strategy: "single-pass",
  ci_fail_on: "critical",
  repo_intel: true,
  enabled: true,
  version: 1,
};
const OTHER: Agent = { ...AGENT, id: "ag2", name: "Style Reviewer", enabled: false };

beforeEach(() => {
  vi.clearAllMocks();
  h.search = new URLSearchParams();
  h.agent = { data: AGENT, isLoading: false, isError: false };
});

describe("AgentDetailView", () => {
  it("shows the agent's header and its config editor", () => {
    renderWithProviders(<AgentEditorPage />);
    expect(screen.getByRole("heading", { name: "Security Reviewer" })).toBeInTheDocument();
    expect(screen.getByText("openai/gpt-4.1", { selector: "span *, span" })).toBeInTheDocument();
    expect(screen.getByText("Save agent")).toBeInTheDocument();
  });

  it("lists every agent and opens another one on the same tab", async () => {
    const { user } = renderWithProviders(<AgentEditorPage />);
    await user.click(screen.getByText("Style Reviewer"));
    expect(h.push).toHaveBeenCalledWith("/agents/ag2?tab=config");
  });

  it("offers a CI tab selected through ?tab=ci (AC-2)", async () => {
    const { user } = renderWithProviders(<AgentEditorPage />);
    expect(screen.queryByRole("heading", { name: "CI deployment" })).not.toBeInTheDocument();
    await user.click(screen.getByText("CI", { selector: "button, button *" }));
    expect(h.replace).toHaveBeenCalledWith("/agents/ag1?tab=ci");
  });

  it("shows the CI deployment section when the URL selects the CI tab (AC-1, 2)", () => {
    h.search = new URLSearchParams("tab=ci");
    renderWithProviders(<AgentEditorPage />);
    expect(screen.getByRole("heading", { name: "CI deployment" })).toBeInTheDocument();
    expect(screen.queryByText("Save agent")).not.toBeInTheDocument();
  });

  it("marks a disabled agent", () => {
    h.agent = { data: OTHER, isLoading: false, isError: false };
    renderWithProviders(<AgentEditorPage />);
    expect(screen.getByText("disabled")).toBeInTheDocument();
  });

  it("offers a retry when the agent cannot be loaded", async () => {
    h.agent = { data: undefined, isLoading: false, isError: true, error: new Error("boom") };
    const { user } = renderWithProviders(<AgentEditorPage />);
    expect(screen.getByText("Couldn’t load this agent")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /retry/i }));
    expect(h.refetch).toHaveBeenCalled();
  });
});
