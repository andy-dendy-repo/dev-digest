import { describe, it, expect } from "vitest";
import { safeGithubUrl } from "@/lib/github-urls";

describe("safeGithubUrl (AC-104)", () => {
  it("accepts https://github.com URLs", () => {
    expect(safeGithubUrl("https://github.com/acme/api/pull/7")).toBe("https://github.com/acme/api/pull/7");
    expect(safeGithubUrl("https://github.com/acme/api/actions/runs/123")).toBe(
      "https://github.com/acme/api/actions/runs/123",
    );
  });

  it("rejects other schemes, hosts, credentials, ports and junk", () => {
    const rejected: (string | null | undefined)[] = [
      "javascript:alert(1)",
      "data:text/html,<script>1</script>",
      "http://github.com/acme/api",
      "https://evil.example/acme/api",
      "https://github.com.evil.example/acme/api",
      "https://evil.example/https://github.com/",
      "https://www.github.com/acme/api",
      "https://user:pass@github.com/acme/api",
      "https://user@github.com/acme/api",
      "https://github.com:8443/acme/api",
      "not a url",
      "/relative/path",
      "",
      null,
      undefined,
    ];
    for (const url of rejected) expect(safeGithubUrl(url), String(url)).toBeNull();
  });
});
