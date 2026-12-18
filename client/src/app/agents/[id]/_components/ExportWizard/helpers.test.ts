import { describe, it, expect } from "vitest";
import type { CiFile } from "@devdigest/shared";
import {
  editedFiles,
  isValidRepo,
  previewKey,
  requestBody,
  toggleTrigger,
  withEdit,
  zipFilename,
} from "./helpers";

const WORKFLOW: CiFile = { path: ".github/workflows/devdigest-review.yml", contents: "name: a", editable: true };
const MEMORY: CiFile = { path: ".devdigest/memory.jsonl", contents: "", editable: false };
const RUNNER: CiFile = { path: ".devdigest/runner/index.js", contents: "", editable: false, bundled: true, size_bytes: 2048 };

describe("isValidRepo (AC-20)", () => {
  it("accepts owner/name with letters, digits, - _ .", () => {
    for (const ok of ["acme/api", "a-b_c.d/e.f-g_h", "A1/B2"]) expect(isValidRepo(ok), ok).toBe(true);
  });

  it("rejects anything else", () => {
    for (const bad of ["", "acme", "acme/", "/api", "a/b/c", "a b/c", "acme/ap i", "acme/api ", "a@b/c", "https://github.com/a/b"]) {
      expect(isValidRepo(bad), bad).toBe(false);
    }
  });
});

describe("edit helpers (AC-21, AC-25, AC-28)", () => {
  it("editedFiles returns only changed editable files", () => {
    const files = [WORKFLOW, MEMORY, RUNNER];
    const edits = {
      [WORKFLOW.path]: "name: b",
      [MEMORY.path]: "tampered",
      [RUNNER.path]: "tampered",
    };
    expect(editedFiles(files, edits)).toEqual([{ path: WORKFLOW.path, contents: "name: b" }]);
    expect(editedFiles(files, {})).toEqual([]);
    expect(editedFiles(files, { [WORKFLOW.path]: "name: a" })).toEqual([]);
  });

  it("withEdit records an edit and drops it when the original is typed back", () => {
    const edited = withEdit({}, WORKFLOW, "name: b");
    expect(edited).toEqual({ [WORKFLOW.path]: "name: b" });
    expect(withEdit(edited, WORKFLOW, "name: a")).toEqual({});
  });
});

describe("toggleTrigger / previewKey / zipFilename", () => {
  it("toggles a trigger and keeps the canonical order", () => {
    expect(toggleTrigger(["opened", "synchronize"], "reopened")).toEqual(["opened", "synchronize", "reopened"]);
    expect(toggleTrigger(["synchronize"], "opened")).toEqual(["opened", "synchronize"]);
    expect(toggleTrigger(["opened", "synchronize"], "opened")).toEqual(["synchronize"]);
  });

  it("previewKey changes with repo, triggers and post-as", () => {
    const base = { repo: "acme/api", triggers: ["opened"] as const, postAs: "github_review" as const };
    const key = previewKey(base);
    expect(previewKey({ ...base })).toBe(key);
    expect(previewKey({ ...base, repo: "acme/web" })).not.toBe(key);
    expect(previewKey({ ...base, triggers: ["opened", "reopened"] })).not.toBe(key);
    expect(previewKey({ ...base, postAs: "none" })).not.toBe(key);
  });

  it("zipFilename is devdigest-ci-<repo-name>.zip (AC-45)", () => {
    expect(zipFilename("acme/payments-api")).toBe("devdigest-ci-payments-api.zip");
  });

  it("requestBody sends files only when something was edited", () => {
    const choices = { repo: "acme/api", triggers: ["opened"] as const, postAs: "none" as const };
    expect(requestBody(choices, "open_pr")).not.toHaveProperty("files");
    expect(requestBody(choices, "open_pr", [])).not.toHaveProperty("files");
    expect(requestBody(choices, "files", [{ path: "p", contents: "c" }])).toMatchObject({
      action: "files",
      files: [{ path: "p", contents: "c" }],
    });
  });
});
