import { describe, it, expect, afterEach, vi } from "vitest";
import { screen, cleanup, within } from "@testing-library/react";
import { renderWithProviders } from "@/test/render";
import type { RunTrace } from "@devdigest/shared";

// Mock the trace hooks so the drawer renders without a query client / SSE.
const h = vi.hoisted(() => ({ trace: null as unknown }));
const BASE: RunTrace = {
  config: { agent: "Security", version: "1", provider: "openai", model: "gpt-4.1", pr: 482, source: "local" },
  stats: { duration_ms: 8200, tokens_in: 12000, tokens_out: 1500, cost_usd: 0.0123, findings: 2, grounding: "2/2 passed" },
  prompt_assembly: {
    system: "You are a reviewer.",
    skills: "### test-corner-cases",
    memory: null,
    specs: null,
    user: "Review PR #482",
    section_tokens: { system: 40, skills: 212, user: 900 },
    skills_detail: [{ id: "s1", name: "test-corner-cases", version: 3, tokens: 212 }],
  },
  tool_calls: [{ tool: "review_file", args: "src/config.ts", meta: "single-pass", ms: 1200 }],
  raw_output: '{"verdict":"request_changes"}',
  memory_pulled: [{ pr: 471, text: "rate-limit public endpoints" }],
  specs_read: [],
  log: [
    { t: "00.10", kind: "info", msg: "Starting review with agent Security" },
    { t: "00.90", kind: "result", msg: "Citation grounding: 2/2 passed" },
  ],
};

h.trace = BASE;
vi.mock("@/lib/hooks/trace", () => ({
  useRunTrace: () => ({ data: h.trace as RunTrace, isLoading: false }),
}));
vi.mock("@/lib/hooks/reviews", () => ({
  useRunEvents: () => ({ events: [], running: false }),
}));

import { RunTraceDrawer } from "./RunTraceDrawer";

afterEach(() => {
  cleanup();
  h.trace = BASE;
});

const renderDrawer = () =>
  renderWithProviders(
    <div data-theme="dark">
      <RunTraceDrawer runId="r1" agentName="Security" prNumber={482} onClose={() => {}} />
    </div>,
  );

describe("A5 Run Trace drawer (smoke)", () => {
  it("renders the trace tabs and stats", () => {
    renderDrawer();
    expect(screen.getByText("Configuration")).toBeInTheDocument();
    expect(screen.getByText("Stats")).toBeInTheDocument();
    expect(screen.getByText("2/2 passed")).toBeInTheDocument();
    expect(screen.getByText("Tool calls")).toBeInTheDocument();
    // M1 run cost badge — COST stat with ≥ 3 decimals
    expect(screen.getByText("COST")).toBeInTheDocument();
    expect(screen.getByText("$0.012")).toBeInTheDocument();
    // duration and tokens use the shared formatters (one token style app-wide)
    expect(screen.getByText("8.2s")).toBeInTheDocument();
    expect(screen.getByText("12.0K→1.5K")).toBeInTheDocument();
  });

  it("prompt assembly shows tokens per block and the skills in the skills block", async () => {
    const { user } = renderDrawer();
    await user.click(screen.getByText("Prompt assembly"));
    expect(screen.getByText("Skills (dynamic)")).toBeInTheDocument();
    expect(screen.getByText("212 tok")).toBeInTheDocument();
    expect(screen.getByText("40 tok")).toBeInTheDocument();
    const list = screen.getByRole("list", { name: "Skills in this prompt" });
    expect(list).toHaveTextContent("test-corner-cases · v3 · 212 tok");
  });

  it("shows the project-context documents: chips in order, per-doc tokens, the full text on expand, and skipped rows", async () => {
    h.trace = {
      ...BASE,
      specs_read: ["specs/auth.md", "docs/api.md"],
      specs_skipped: [{ path: "docs/gone.md", reason: "missing" }],
      prompt_assembly: {
        ...BASE.prompt_assembly,
        specs: "<untrusted>AUTH RULES TEXT</untrusted>",
        section_tokens: { ...BASE.prompt_assembly.section_tokens, specs: 77 },
        specs_detail: [
          { path: "specs/auth.md", tokens: 40, from: "agent" },
          { path: "docs/api.md", tokens: 30, from: "skill", skill_name: "api-rules" },
        ],
      },
    };
    const { user } = renderDrawer();

    const chips = screen.getAllByText(/^(specs\/auth\.md|docs\/api\.md)$/);
    expect(chips.map((c) => c.textContent)).toEqual(["specs/auth.md", "docs/api.md"]);
    expect(screen.getByRole("list", { name: "Skipped" })).toHaveTextContent("docs/gone.md (file not found)");

    await user.click(screen.getByText("Prompt assembly"));
    expect(screen.getByText("Project context — attached specs (untrusted)")).toBeInTheDocument();
    expect(screen.getByText("77 tok")).toBeInTheDocument();
    const list = screen.getByRole("list", { name: "Project context documents in this prompt" });
    expect(list).toHaveTextContent("specs/auth.md · 40 tok · agent");
    expect(list).toHaveTextContent("docs/api.md · 30 tok · via skill api-rules");

    expect(screen.queryByText(/AUTH RULES TEXT/)).not.toBeInTheDocument();
    await user.click(screen.getByText("Project context — attached specs (untrusted)"));
    expect(screen.getByText(/AUTH RULES TEXT/)).toBeInTheDocument();
  });

  it("offers copy and full-screen on the specs section, and the full-screen view shows the specs text (AC-54)", async () => {
    h.trace = {
      ...BASE,
      prompt_assembly: { ...BASE.prompt_assembly, specs: "<untrusted>AUTH RULES TEXT</untrusted>" },
    };
    const { user } = renderDrawer();
    await user.click(screen.getByText("Prompt assembly"));

    const head = screen.getByText("Project context — attached specs (untrusted)").parentElement!;
    expect(within(head).getByRole("button", { name: "Copy" })).toBeInTheDocument();
    await user.click(within(head).getByRole("button", { name: "Open fullscreen" }));
    // The drawer is a dialog too; the full-screen modal is the one opened last.
    const dialogs = await screen.findAllByRole("dialog");
    expect(dialogs).toHaveLength(2);
    expect(dialogs[1]).toHaveTextContent("AUTH RULES TEXT");
  });

  it("shows the section_tokens.specs total in the header while rows show their own tokens (AC-56)", async () => {
    h.trace = {
      ...BASE,
      specs_read: ["specs/auth.md", "docs/api.md"],
      prompt_assembly: {
        ...BASE.prompt_assembly,
        specs: "<untrusted>AUTH RULES TEXT</untrusted>",
        section_tokens: { ...BASE.prompt_assembly.section_tokens, specs: 55 },
        specs_detail: [
          { path: "specs/auth.md", tokens: 40, from: "agent" },
          { path: "docs/api.md", tokens: 30, from: "agent" },
        ],
      },
    };
    const { user } = renderDrawer();
    await user.click(screen.getByText("Prompt assembly"));

    const head = screen.getByText("Project context — attached specs (untrusted)").parentElement!;
    expect(within(head).getByText("55 tok")).toBeInTheDocument();
    expect(within(head).queryByText("70 tok")).not.toBeInTheDocument();
    const list = screen.getByRole("list", { name: "Project context documents in this prompt" });
    expect(list).toHaveTextContent("specs/auth.md · 40 tok");
    expect(list).toHaveTextContent("docs/api.md · 30 tok");
  });

  it("renders an older trace without specs_detail or specs_skipped as before", async () => {
    h.trace = { ...BASE, prompt_assembly: { ...BASE.prompt_assembly, specs: "legacy specs text" } };
    const { user } = renderDrawer();

    expect(screen.queryByRole("list", { name: "Skipped" })).not.toBeInTheDocument();
    await user.click(screen.getByText("Prompt assembly"));
    expect(screen.getByText("Project context — attached specs (untrusted)")).toBeInTheDocument();
    expect(screen.queryByRole("list", { name: "Project context documents in this prompt" })).not.toBeInTheDocument();
  });

  it("switches to the live log tab", async () => {
    const { user } = renderDrawer();
    await user.click(screen.getByText("log"));
    // LiveLogStream renders its filter input
    expect(screen.getByPlaceholderText("Filter log…")).toBeInTheDocument();
  });
});
