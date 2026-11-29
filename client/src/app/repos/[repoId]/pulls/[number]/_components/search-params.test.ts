import { describe, it, expect } from "vitest";
import { withSearchParam } from "./search-params";

describe("withSearchParam", () => {
  it("adds a param, replaces an existing one, keeps the others", () => {
    expect(withSearchParam("/p", null, "tab", "overview")).toBe("/p?tab=overview");
    expect(withSearchParam("/p", new URLSearchParams("a=1"), "tab", "overview")).toBe("/p?a=1&tab=overview");
    expect(withSearchParam("/p", new URLSearchParams("tab=findings&a=1"), "tab", "overview")).toBe("/p?tab=overview&a=1");
  });

  it("removes a param on null and drops the `?` when nothing is left", () => {
    expect(withSearchParam("/p", new URLSearchParams("tab=x"), "tab", null)).toBe("/p");
    expect(withSearchParam("/p", new URLSearchParams("tab=x&a=1"), "tab", null)).toBe("/p?a=1");
  });

  it("encodes the value", () => {
    expect(withSearchParam("/p", undefined, "q", "a b&c=d")).toBe("/p?q=a+b%26c%3Dd");
  });
});
