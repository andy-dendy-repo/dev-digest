// Run: node --test .claude/agents/hooks/
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { backupFile, mutate, parseArgs } from "./mutate.mjs";

// A throwaway project: client/src/math.mjs + a node "test" that checks it.
function fixture() {
  const root = mkdtempSync(join(tmpdir(), "mutate-fixture-"));
  mkdirSync(join(root, "client/src"), { recursive: true });
  writeFileSync(join(root, "client/src/math.mjs"), "export const max = (a, b) => (a > b ? a : b);\n");
  writeFileSync(
    join(root, "client/check.mjs"),
    'import { max } from "./src/math.mjs";\nif (max(2, 1) !== 2 || max(1, 2) !== 2) process.exit(1);\n',
  );
  writeFileSync(join(root, "client/weak.mjs"), "process.exit(0);\n");
  return root;
}
// Tests run plain `node` instead of pnpm/vitest, so the argv check is relaxed here.
const anyArgv = () => null;
const base = { file: "client/src/math.mjs", line: 1, from: "a > b", to: "a < b", cwd: "client" };

test("KILLED when the test fails under the mutation; file restored", () => {
  const root = fixture();
  const before = readFileSync(join(root, base.file), "utf8");
  const r = mutate({ ...base, argv: ["node", "check.mjs"] }, { root, checkArgv: anyArgv, backupDir: root });
  assert.equal(r.status, "KILLED");
  assert.equal(r.restored, true);
  assert.equal(readFileSync(join(root, base.file), "utf8"), before);
  rmSync(root, { recursive: true });
});

test("SURVIVED when the test still passes; file restored", () => {
  const root = fixture();
  const before = readFileSync(join(root, base.file), "utf8");
  const r = mutate({ ...base, argv: ["node", "weak.mjs"] }, { root, checkArgv: anyArgv, backupDir: root });
  assert.equal(r.status, "SURVIVED");
  assert.equal(readFileSync(join(root, base.file), "utf8"), before);
  rmSync(root, { recursive: true });
});

test("ERROR when the baseline is already red; file untouched", () => {
  const root = fixture();
  writeFileSync(join(root, "client/red.mjs"), "process.exit(1);\n");
  const r = mutate({ ...base, argv: ["node", "red.mjs"] }, { root, checkArgv: anyArgv, backupDir: root });
  assert.equal(r.status, "ERROR");
  assert.match(r.reason, /baseline/);
  rmSync(root, { recursive: true });
});

test("ERROR when `from` is not exactly once on the line", () => {
  const root = fixture();
  for (const from of ["nope", "a"]) {
    const r = mutate({ ...base, from, argv: ["node", "check.mjs"] }, { root, checkArgv: anyArgv, backupDir: root });
    assert.equal(r.status, "ERROR", from);
    assert.match(r.reason, /exactly once/);
  }
  rmSync(root, { recursive: true });
});

test("ERROR for files outside production src, and for disallowed test commands", () => {
  const root = fixture();
  for (const file of ["client/check.mjs", "client/src/x.test.ts", "../etc/passwd", "server/src/vendor/shared/a.ts"]) {
    const r = mutate({ ...base, file, argv: ["node", "check.mjs"] }, { root, checkArgv: anyArgv, backupDir: root });
    assert.equal(r.status, "ERROR", file);
  }
  const r = mutate({ ...base, argv: ["rm", "-rf", "src"] }, { root, backupDir: root }); // real argv check
  assert.equal(r.status, "ERROR");
  assert.match(r.reason, /test command/);
  assert.ok(existsSync(join(root, "client/src/math.mjs")));
  rmSync(root, { recursive: true });
});

test("a stale backup from a killed run is restored first", () => {
  const root = fixture();
  const original = readFileSync(join(root, base.file), "utf8");
  writeFileSync(join(root, base.file), "BROKEN\n");
  const backup = backupFile(root, root);
  writeFileSync(backup, JSON.stringify({ file: base.file, original: Buffer.from(original).toString("base64") }));
  const r = mutate({ ...base, argv: ["node", "check.mjs"] }, { root, checkArgv: anyArgv, backupDir: root });
  assert.equal(r.recovered, base.file);
  assert.equal(r.status, "KILLED");
  assert.equal(readFileSync(join(root, base.file), "utf8"), original);
  assert.equal(existsSync(backup), false);
  rmSync(root, { recursive: true });
});

test("parseArgs", () => {
  assert.deepEqual(
    parseArgs(["--file", "client/src/a.ts", "--line", "3", "--from", "a > b", "--to", "a >= b", "--cwd", "client", "--", "pnpm", "test"]),
    { file: "client/src/a.ts", line: 3, from: "a > b", to: "a >= b", cwd: "client", baseline: true, argv: ["pnpm", "test"] },
  );
  assert.throws(() => parseArgs(["--file", "x", "--", "pnpm", "test"]), /--line/);
  assert.throws(() => parseArgs(["--file", "x", "--line", "1", "--from", "a", "--to", "b"]), /--/);
});
