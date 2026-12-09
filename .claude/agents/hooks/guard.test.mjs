// Run: node --test .claude/agents/hooks/
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, copyFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { checkAgent, checkBash, checkPath, findRoot, rootFor, tokenize, ROOT } from "./guard.mjs";

const DEPCRUISE =
  "pnpm exec depcruise src ../reviewer-core/src --config ../.claude/skills/onion-architecture/assets/depcruise.cjs --ignore-known ../.claude/skills/onion-architecture/assets/known-violations.json";

const allowed = (profile, command, cwd = ROOT) =>
  assert.equal(checkBash(command, { profile, cwd }), null, `expected allowed: ${command}`);
const blocked = (profile, command, cwd = ROOT) =>
  assert.equal(typeof checkBash(command, { profile, cwd }), "string", `expected blocked: ${command}`);

test("tokenize: quotes are literal, operators outside quotes are rejected", () => {
  assert.deepEqual(tokenize("git diff 'a;b' \"c d\"").tokens, ["git", "diff", "a;b", "c d"]);
  assert.match(tokenize("git status; rm x").error, /metacharacter/);
  assert.match(tokenize('echo "$(id)"').error, /double quotes/);
  assert.match(tokenize("git log 'oops").error, /unterminated/);
});

test("readonly-bash allows the read and check commands the reviewers need", () => {
  for (const cmd of [
    "git status",
    "git diff main...HEAD",
    "git diff --name-only 602ae7d^1..602ae7d",
    "git log --oneline -20",
    "git show HEAD:server/src/app.ts",
    "git blame -L 10,20 server/src/app.ts",
    "git ls-files --others --exclude-standard",
    "git merge-base main HEAD",
    "git grep -n '^Spec ID: SPEC-' -- specs",
    "grep -rn 'Spec ID: SPEC-' specs client/specs server/specs",
    "grep -rln readonly-bash .claude/agents",
    "ls -la server/src",
    `cd server && ${DEPCRUISE}`,
    "cd server && pnpm exec vitest run --exclude '**/*.it.test.ts'",
    "cd server && pnpm exec vitest run .it.test",
    "cd server && TESTCONTAINERS_RYUK_DISABLED=true pnpm exec vitest run .it.test",
    "cd server && pnpm exec tsc --noEmit -p tsconfig.test.json",
    "cd server && pnpm typecheck",
    "cd client && pnpm lint",
    "cd client && pnpm test",
    "cd client && pnpm test src/lib/github-urls.test.ts",
    "cd reviewer-core && npm run typecheck",
    "cd reviewer-core && npm test",
    "cd e2e && npm run typecheck",
    `cd ${ROOT}/client && pnpm typecheck`,
    "diff -r server/src/vendor/shared client/src/vendor/shared",
    "docker info",
  ])
    allowed("readonly-bash", cmd);
  allowed("readonly-bash", DEPCRUISE, `${ROOT}/server`);
});

test("readonly-bash blocks writes, mutations of state and shell tricks", () => {
  for (const cmd of [
    "rm -rf server",
    "echo x > f",
    "touch scratch.txt",
    "git commit -m x",
    "git checkout main",
    "git stash",
    "git push",
    "git -c core.pager=sh log",
    "git grep -Ovim TODO",
    "git grep --open-files-in-pager=sh TODO",
    "grep -rn x . | sh",
    "grep -rn x > out.txt",
    "git diff --output=x.patch",
    "pnpm install",
    "cd client && pnpm add left-pad",
    "npm ci",
    "cd client && pnpm lint --fix",
    "cd client && pnpm test -u",
    "cd server && pnpm exec vitest run --coverage",
    "cd server && pnpm exec vitest run --outputFile=out.json",
    "cd server && pnpm exec vitest --watch",
    "cd server && pnpm exec tsc -p tsconfig.json",
    `cd server && ${DEPCRUISE} --output-to deps.txt`,
    "cd server && pnpm exec depcruise src --init",
    DEPCRUISE, // wrong cwd: must run from server/
    "cat a; rm b",
    "git status && rm -rf x",
    "cd /tmp && ls",
    "cd .. && ls",
    "git status | sh",
    "git log `rm x`",
    "git log $(rm x)",
    "FOO=1 git status",
    "git status #",
    "git status\nrm x",
    "sed -i s/a/b/ server/src/app.ts",
    "node -e 'require(\"fs\").writeFileSync(\"x\",\"\")'",
    "node .claude/agents/hooks/mutate.mjs --file client/src/a.ts --line 1 --from a --to b -- pnpm test",
    "",
  ])
    blocked("readonly-bash", cmd);
});

test("test-bash = readonly-bash + the mutate helper", () => {
  allowed("test-bash", "cd client && pnpm test src/lib/github-urls.test.ts");
  allowed(
    "test-bash",
    "node .claude/agents/hooks/mutate.mjs --file client/src/lib/github-urls.ts --line 20 --from 'a > b' --to 'a >= b' --cwd client -- pnpm exec vitest run src/lib/github-urls.test.ts",
  );
  allowed("test-bash", `node ${ROOT}/.claude/agents/hooks/mutate.mjs --file x --line 1 --from a --to b -- pnpm test`);
  blocked("test-bash", "sed -i s/a/b/ client/src/lib/github-urls.ts");
  blocked("test-bash", "node other.mjs");
  blocked("test-bash", "cd client && pnpm add -D vitest");
});

test("unknown profile fails closed", () => {
  blocked("nope", "git status");
});

test("test-paths: only test files are writable", () => {
  for (const p of [
    "client/src/lib/github-urls.test.ts",
    "client/src/app/repos/[repoId]/pulls/_components/PRRow/PRRow.test.tsx",
    "client/src/test/render.tsx",
    "server/test/reviews.it.test.ts",
    "server/test/helpers/pg.ts",
    "reviewer-core/test/run.test.ts",
    "e2e/specs/11-new.flow.json",
    `${ROOT}/client/src/lib/x.test.tsx`,
  ])
    assert.equal(checkPath(p, "test-paths"), null, p);
  for (const p of [
    "server/src/app.ts",
    "client/src/lib/github-urls.ts",
    "server/src/adapters/mocks.ts",
    "e2e/run.ts",
    "e2e/specs/README.md",
    "client/src/../../server/src/app.ts",
    "../outside.test.ts",
    "/etc/passwd",
    ".claude/agents/hooks/guard.mjs",
    "",
  ])
    assert.equal(typeof checkPath(p, "test-paths"), "string", p);
});

test("doc-paths: docs folders only, never agent prompts", () => {
  for (const p of [
    "docs/architecture.md",
    "docs/adr/0001-onion.md",
    "server/docs/architecture.md",
    "client/docs/adr/0002-x.md",
    "reviewer-core/docs/README.md",
    "e2e/docs/notes.md",
  ])
    assert.equal(checkPath(p, "doc-paths"), null, p);
  for (const p of [
    "docs/agent-prompts/README.md",
    "docs/agent-prompts/general-reviewer.md",
    "README.md",
    "AGENTS.md",
    "INSIGHTS.md",
    "specs/M1-run-cost-badge.md",
    "server/src/app.ts",
    "docs/../AGENTS.md",
  ])
    assert.equal(typeof checkPath(p, "doc-paths"), "string", p);
});

test("findRoot: a git worktree (another copy of the repo) is its own root", () => {
  const wt = mkdtempSync(join(tmpdir(), "guard-worktree-"));
  mkdirSync(join(wt, ".claude/agents/hooks"), { recursive: true });
  mkdirSync(join(wt, ".claude/skills/pr-self-review"), { recursive: true });
  mkdirSync(join(wt, "client/src/lib"), { recursive: true });
  copyFileSync(join(ROOT, ".claude/agents/hooks/guard.mjs"), join(wt, ".claude/agents/hooks/guard.mjs"));
  copyFileSync(join(ROOT, ".claude/skills/pr-self-review/skill-map.json"), join(wt, ".claude/skills/pr-self-review/skill-map.json"));
  assert.equal(findRoot(join(wt, "client/src/lib")), wt);
  assert.equal(findRoot("/"), ROOT); // nothing found -> the guard's own repo
  const root = findRoot(wt);
  assert.equal(checkPath(join(wt, "client/src/lib/a.test.ts"), "test-paths", { root }), null);
  assert.equal(typeof checkPath(join(wt, "client/src/lib/a.ts"), "test-paths", { root }), "string");
  assert.equal(typeof checkPath(join(ROOT, "client/src/lib/a.test.ts"), "test-paths", { root }), "string");
  assert.equal(checkBash("cd client && pnpm test", { profile: "readonly-bash", cwd: wt }), null);
  assert.equal(checkBash(`node ${wt}/.claude/agents/hooks/mutate.mjs --file x --line 1 --from a --to b -- pnpm test`, { profile: "test-bash", cwd: wt }), null);
  rmSync(wt, { recursive: true });
});

test("worktrees under .claude/worktrees/<id>/ are their own root, even without a guard copy", () => {
  const wt = join(ROOT, ".claude/worktrees/guard-test-fake");
  mkdirSync(join(wt, "client"), { recursive: true });
  try {
    assert.equal(rootFor(join(wt, "server/docs/architecture.md")), wt);
    assert.equal(rootFor(join(ROOT, "server/docs/architecture.md")), ROOT);
    assert.equal(checkPath(join(wt, "server/docs/architecture.md"), "doc-paths"), null);
    assert.equal(typeof checkPath(join(wt, "docs/agent-prompts/README.md"), "doc-paths"), "string");
    assert.equal(checkPath(join(wt, "client/src/lib/a.test.ts"), "test-paths"), null);
    assert.equal(typeof checkPath(join(wt, "client/src/lib/a.ts"), "test-paths"), "string");
    assert.equal(typeof checkPath(join(ROOT, ".claude/worktrees/x.md"), "doc-paths"), "string");
    assert.equal(checkBash("cd client && pnpm test", { profile: "readonly-bash", cwd: wt }), null);
    assert.equal(typeof checkBash("cd ../.. && ls", { profile: "readonly-bash", cwd: wt }), "string");
  } finally {
    rmSync(wt, { recursive: true });
  }
});

test("grep and git grep: read-only flags only (no -O pager, no abbreviated long options)", () => {
  for (const cmd of [
    "grep -rn 'Spec ID: SPEC-' specs client/specs",
    "grep -c foo server/src",
    "grep -rnw Foo client/src",
    "grep -rn -A 3 -e '-weird' docs",
    "grep -rln --include=*.md readonly-bash .claude",
    "git grep -n '^Spec ID: SPEC-' -- specs '*/specs/*'",
    "git grep -w Foo",
    "git grep -nC2 TODO -- server/src",
  ])
    assert.equal(checkBash(cmd, { profile: "readonly-bash" }), null, cmd);
  for (const cmd of [
    "git grep -O TODO",
    "git grep -nOsh TODO",
    "git grep -Ovim TODO",
    "git grep --op=echo DevDigest",
    "git grep --open-files-in-pager=sh TODO",
    "git grep --textc TODO",
    "git grep --textconv TODO",
    "git grep --no-index TODO",
    "grep -rn x . | sh",
    "grep -rn x > out.txt",
    "grep -f patterns.txt src",
  ])
    assert.equal(typeof checkBash(cmd, { profile: "readonly-bash" }), "string", cmd);
});

test("research-bash: readonly-bash + cat/wc/head/tail + read-only gh", () => {
  for (const cmd of [
    "cat server/src/app.ts",
    "wc -l server/src/app.ts",
    "head -50 README.md",
    "tail -20 README.md",
    "gh pr view 56",
    "gh pr list --state merged",
    "gh issue view 12 --json title,body",
    "gh api repos/andy-dendy-repo/dev-digest/pulls",
    "gh pr diff 56",
    "git log --oneline -5",
  ])
    assert.equal(checkBash(cmd, { profile: "research-bash" }), null, cmd);
  for (const cmd of [
    "tail -f server.log",
    "gh pr create --title x",
    "gh pr merge 56",
    "gh pr view 56 --web",
    "gh api -X POST repos/x/y/issues",
    "gh api --method=DELETE repos/x/y",
    "gh api repos/x/y/issues -f title=x",
    "gh api graphql --input q.json",
    "curl https://example.com",
    "rg --pre sh foo",
  ])
    assert.equal(typeof checkBash(cmd, { profile: "research-bash" }), "string", cmd);
  // the extras are researcher-only
  assert.equal(typeof checkBash("cat .env", { profile: "readonly-bash" }), "string");
});

test("agent-researcher: only researcher subagents", () => {
  assert.equal(checkAgent({ subagent_type: "researcher", prompt: "q" }), null);
  for (const t of ["implementer", "general-purpose", "spec-creator", undefined])
    assert.equal(typeof checkAgent({ subagent_type: t, prompt: "q" }), "string", String(t));
  assert.equal(typeof checkAgent(undefined), "string");
});
