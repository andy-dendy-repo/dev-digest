import { describe, it, expect } from "vitest";
import { activeKeyFor, repoSwitchHref } from "./helpers";

describe("app-shell helpers", () => {
  it("keeps a repo-scoped section when switching repos, else goes to Pulls", () => {
    expect(repoSwitchHref("/repos/r1/conventions", "r2")).toBe("/repos/r2/conventions");
    expect(repoSwitchHref("/repos/r1/context", "r2")).toBe("/repos/r2/context");
    expect(repoSwitchHref("/repos/r1/pulls/42", "r2")).toBe("/repos/r2/pulls");
    expect(repoSwitchHref("/skills", "r2")).toBe("/repos/r2/pulls");
  });

  it("marks Conventions active on its page", () => {
    expect(activeKeyFor("/repos/r1/conventions")).toBe("conventions");
  });

  it("marks Multi-Agent Review active on its list and results pages (AC-51)", () => {
    expect(activeKeyFor("/multi-agent-review")).toBe("multi-agent");
    expect(activeKeyFor("/multi-agent-review/abc")).toBe("multi-agent");
  });
});
