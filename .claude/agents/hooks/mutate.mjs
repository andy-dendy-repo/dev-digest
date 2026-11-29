#!/usr/bin/env node
// One-mutation check for test-writer: does the new test actually fail when the behaviour breaks?
// Mutation testing = a tool changes the code, runs the tests, and the mutant is "killed" (a test
// failed) or "survived" (all passed) — https://stryker-mutator.io/docs/. This is the smallest
// dependency-free version of that: one mutation, always restored.
//
//   node .claude/agents/hooks/mutate.mjs --file <path> --line <n> --from '<text>' --to '<text>' \
//        [--cwd <module>] [--no-baseline] -- <test command…>
//
// 1. restores a backup left by a killed earlier run, if any
// 2. runs the test command unmutated (baseline must be green)
// 3. replaces <from> with <to> on line <n> (<from> must occur exactly once on that line)
// 4. runs the test command, restores the file (finally + SIGINT/SIGTERM), checks the sha256
// Output: KILLED (exit 0) · SURVIVED (exit 1) · ERROR (exit 2).
// Only production files under client|server|reviewer-core/src (not tests, not vendor/shared).
// The test command must pass guard.mjs's read-only allowlist and runs without a shell.
import { createHash } from "node:crypto";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { ROOT, checkArgv } from "./guard.mjs";

const MODULES = ["client", "server", "reviewer-core", "e2e"];
const sha = (buf) => createHash("sha256").update(buf).digest("hex");

export const backupFile = (root, dir = tmpdir()) => join(dir, `devdigest-mutate-${sha(root).slice(0, 12)}.json`);

export function parseArgs(args) {
  const dash = args.indexOf("--");
  if (dash === -1) throw new Error("missing `-- <test command>`");
  const opts = { baseline: true, cwd: "" };
  const head = args.slice(0, dash);
  for (let i = 0; i < head.length; i++) {
    const k = head[i];
    if (k === "--no-baseline") opts.baseline = false;
    else if (["--file", "--line", "--from", "--to", "--cwd"].includes(k) && i + 1 < head.length) opts[k.slice(2)] = head[++i];
    else throw new Error(`unknown or incomplete option "${k}"`);
  }
  for (const k of ["file", "line", "from", "to"]) if (opts[k] === undefined) throw new Error(`missing --${k}`);
  const line = Number(opts.line);
  if (!Number.isInteger(line) || line < 1) throw new Error("--line must be a positive integer");
  const argv = args.slice(dash + 1);
  if (!argv.length) throw new Error("empty test command after `--`");
  return { file: opts.file, line, from: opts.from, to: opts.to, cwd: opts.cwd, baseline: opts.baseline, argv };
}

function inScope(rel) {
  return (
    /^(client|server|reviewer-core)\/src\//.test(rel) &&
    !/\.test\.[cm]?[jt]sx?$/.test(rel) &&
    !/\/vendor\/shared\//.test(rel) &&
    !rel.includes("/../")
  );
}

function run(argv, cwd) {
  const r = spawnSync(argv[0], argv.slice(1), { cwd, encoding: "utf8", timeout: 15 * 60 * 1000, shell: false });
  const out = `${r.stdout ?? ""}${r.stderr ?? ""}${r.error ? `\n${r.error.message}` : ""}`;
  return { code: r.status ?? 1, tail: out.trim().split("\n").slice(-20).join("\n") };
}

/** Returns { status: KILLED|SURVIVED|ERROR, reason?, restored?, recovered?, tail? } */
export function mutate(opts, { root = ROOT, checkArgv: check = checkArgv, backupDir = tmpdir() } = {}) {
  const backup = backupFile(root, backupDir);
  const result = { file: opts.file, line: opts.line, from: opts.from, to: opts.to };

  if (existsSync(backup)) {
    const stale = JSON.parse(readFileSync(backup, "utf8"));
    writeFileSync(resolve(root, stale.file), Buffer.from(stale.original, "base64"));
    rmSync(backup);
    result.recovered = stale.file;
  }

  const abs = isAbsolute(opts.file) ? resolve(opts.file) : resolve(root, opts.file);
  const rel = relative(root, abs).split(sep).join("/");
  if (rel.startsWith("..") || !inScope(rel))
    return { ...result, status: "ERROR", reason: `${opts.file}: only production files under client|server|reviewer-core/src (no tests, no vendor/shared)` };
  if (!existsSync(abs)) return { ...result, status: "ERROR", reason: `${rel} does not exist` };
  if (opts.cwd && !MODULES.includes(opts.cwd)) return { ...result, status: "ERROR", reason: `--cwd must be one of ${MODULES.join(", ")}` };
  const denied = check(opts.argv, { module: opts.cwd || "", root });
  if (denied) return { ...result, status: "ERROR", reason: `test command not allowed: ${denied}` };
  const cwd = resolve(root, opts.cwd || "");

  const original = readFileSync(abs);
  const lines = original.toString("utf8").split("\n");
  const target = lines[opts.line - 1];
  const count = target === undefined ? 0 : target.split(opts.from).length - 1;
  if (!opts.from || count !== 1)
    return { ...result, status: "ERROR", reason: `--from must occur exactly once on line ${opts.line} (found ${count})` };

  if (opts.baseline !== false) {
    const base = run(opts.argv, cwd);
    if (base.code !== 0) return { ...result, status: "ERROR", reason: "baseline is red: the test fails without the mutation", tail: base.tail };
  }

  lines[opts.line - 1] = target.replace(opts.from, opts.to);
  const restore = () => {
    writeFileSync(abs, original);
    rmSync(backup, { force: true });
  };
  const onSignal = () => {
    restore();
    process.exit(130);
  };
  writeFileSync(backup, JSON.stringify({ file: rel, original: original.toString("base64") }));
  process.once("SIGINT", onSignal);
  process.once("SIGTERM", onSignal);
  let mutated;
  try {
    writeFileSync(abs, lines.join("\n"));
    mutated = run(opts.argv, cwd);
  } finally {
    restore();
    process.removeListener("SIGINT", onSignal);
    process.removeListener("SIGTERM", onSignal);
  }
  const restored = sha(readFileSync(abs)) === sha(original);
  if (!restored) return { ...result, status: "ERROR", restored, reason: `${rel} differs from the original after restore — check git diff` };
  return { ...result, status: mutated.code !== 0 ? "KILLED" : "SURVIVED", restored, tail: mutated.tail };
}

function main() {
  let opts;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (e) {
    process.stdout.write(`mutate: ERROR — ${e.message}\n`);
    process.exit(2);
  }
  const r = mutate(opts);
  const lines = [
    `mutate: ${r.status}${r.reason ? ` — ${r.reason}` : ""}`,
    `file: ${r.file}:${r.line}`,
    `mutation: \`${r.from}\` → \`${r.to}\``,
    `command (cwd ${opts.cwd || "."}): ${opts.argv.join(" ")}`,
  ];
  if (r.recovered) lines.push(`recovered a stale backup of ${r.recovered} first`);
  if (r.restored !== undefined) lines.push(`restored: ${r.restored ? "yes (sha256 match)" : "NO"}`);
  if (r.tail) lines.push("--- last 20 lines of test output ---", r.tail);
  process.stdout.write(`${lines.join("\n")}\n`);
  process.exit(r.status === "KILLED" ? 0 : r.status === "SURVIVED" ? 1 : 2);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main();
