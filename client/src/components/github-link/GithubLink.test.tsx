import { describe, it, expect } from "vitest";
import { screen } from "@testing-library/react";
import { renderWithProviders } from "@/test/render";
import { GithubLink } from "./GithubLink";

describe("GithubLink (AC-104)", () => {
  it("renders a github.com URL as a new-tab link without opener access", () => {
    renderWithProviders(<GithubLink href="https://github.com/acme/api/pull/7">PR 7</GithubLink>);
    const link = screen.getByRole("link", { name: "PR 7" });
    expect(link).toHaveAttribute("href", "https://github.com/acme/api/pull/7");
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", expect.stringContaining("noopener"));
    expect(link).toHaveAttribute("rel", expect.stringContaining("noreferrer"));
  });

  it("renders plain text, not a link, for unsafe or missing URLs", () => {
    renderWithProviders(
      <>
        <GithubLink href="javascript:alert(1)">js</GithubLink>
        <GithubLink href="http://evil.example/x">evil</GithubLink>
        <GithubLink href="https://github.com:444/x">port</GithubLink>
        <GithubLink href={null}>none</GithubLink>
      </>,
    );
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
    for (const text of ["js", "evil", "port", "none"]) expect(screen.getByText(text)).toBeInTheDocument();
  });
});
