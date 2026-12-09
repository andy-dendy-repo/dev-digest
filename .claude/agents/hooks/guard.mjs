#!/usr/bin/env node
// PreToolUse hook for the project subagents (wired in their frontmatter `hooks:`; runs only while
// that subagent is active). Usage: node guard.mjs <profile>
//
//   readonly-bash  (Bash)        architecture-reviewer, plan-verifier, spec-creator: read/check commands only
//   research-bash  (Bash)        researcher: readonly-bash + cat/wc/head/tail + read-only gh
//   test-bash      (Bash)        test-writer: readonly-bash + mutate.mjs
//   agent-researcher (Agent)     spec-creator, implementation-planner: may spawn only `researcher`
//   test-paths     (Edit|Write)  test-writer: test files only
//   doc-paths      (Edit|Write)  doc-writer: docs folders only, never docs/agent-prompts/
//
// Exit 0 = allow (normal permission rules still apply). Exit 2 = block; stderr is shown to the agent.
// Fail-closed: an unknown profile, an unreadable payload or a missing skill-map blocks.
import { existsSync, readFileSync } from "node:fs";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const MODULES = ["client", "server", "reviewer-core", "e2e", "mcp"];

/**
 * Repo root for a path: a git worktree under <ROOT>/.claude/worktrees/<id>/ (where Agent
 * `isolation: "worktree"` puts them — they may lack this guard if cut from main) is its own root;
 * otherwise the nearest ancestor holding this guard (worktrees elsewhere), else ROOT.
 */
export function rootFor(p) {
  const abs = resolve(p || ROOT);
  const m = relative(ROOT, abs).split(sep).join("/").match(/^\.claude\/worktrees\/[^/]+(?=\/|$)/);
  return m ? resolve(ROOT, m[0]) : findRoot(abs);
}

export function findRoot(start) {
  for (let d = resolve(start || ROOT); ; d = dirname(d)) {
    if (existsSync(resolve(d, ".claude/agents/hooks/guard.mjs"))) return d;
    if (dirname(d) === d) return ROOT;
  }
}
const AND = Symbol("&&");

// ---------- shell tokenizer (deliberately tiny: anything clever is rejected) ----------
// Single quotes: literal. Double quotes: literal unless $ ` \ appear (rejected).
// Unquoted: only `&&` is an operator; every other shell metacharacter is rejected.
const UNQUOTED_FORBIDDEN = new Set([";", "|", "&", "<", ">", "(", ")", "`", "$", "\\", "#", "\n", "\r", "\0"]);

export function tokenize(cmd) {
  if (/[\n\r\0]/.test(cmd)) return { error: "newlines are not allowed" };
  const tokens = [];
  let cur = "";
  let has = false;
  const push = () => {
    if (has) tokens.push(cur);
    cur = "";
    has = false;
  };
  for (let i = 0; i < cmd.length; ) {
    const c = cmd[i];
    if (c === "'") {
      const j = cmd.indexOf("'", i + 1);
      if (j < 0) return { error: "unterminated quote" };
      cur += cmd.slice(i + 1, j);
      has = true;
      i = j + 1;
    } else if (c === '"') {
      let j = i + 1;
      while (j < cmd.length && cmd[j] !== '"') {
        if ("$`\\".includes(cmd[j])) return { error: `"${cmd[j]}" inside double quotes` };
        j++;
      }
      if (j >= cmd.length) return { error: "unterminated quote" };
      cur += cmd.slice(i + 1, j);
      has = true;
      i = j + 1;
    } else if (c === " " || c === "\t") {
      push();
      i++;
    } else if (c === "&" && cmd[i + 1] === "&") {
      push();
      tokens.push(AND);
      i += 2;
    } else if (UNQUOTED_FORBIDDEN.has(c)) {
      return { error: `shell metacharacter "${c}"` };
    } else {
      cur += c;
      has = true;
      i++;
    }
  }
  push();
  return { tokens };
}

// ---------- read-only command allowlist ----------
const FORBIDDEN_FLAG_PREFIXES = [
  "--fix", "--update", "--watch", "--output", "--coverage", "--ui", "--config", "--api", "--open",
  "--outDir", "--build", "--init", "--write", "--reporter=html", "--ext-diff", "--textconv",
];
const FORBIDDEN_FLAGS = new Set(["-u", "-w", "-c", "-b", "-o", "html"]);
const GIT_READ = new Set(["status", "diff", "log", "show", "blame", "ls-files", "merge-base", "rev-parse"]);

// grep / git grep: only these flags (git grep -O / --open-files-in-pager and textconv would run programs;
// git accepts abbreviated long options, so long flags must match exactly).
const GREP_SHORT = new Set("nrRliLEFwcvhHIsqoxz".split(""));
const GREP_LONG = new Set([
  "--line-number", "--recursive", "--ignore-case", "--files-with-matches", "--files-without-match",
  "--extended-regexp", "--fixed-strings", "--word-regexp", "--count", "--invert-match", "--no-filename",
  "--with-filename", "--quiet", "--only-matching", "--line-regexp", "--untracked", "--cached", "--heading",
  "--break", "--full-name", "--no-color", "--color=never",
]);
const GREP_VALUE_LONG = ["--include=", "--exclude=", "--exclude-dir=", "--max-count=", "--context=", "--before-context=", "--after-context="];

/** Returns null when the grep / git grep arguments use only read-only flags, else a reason. */
export function checkGrepArgs(args) {
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "--") return null; // the rest are paths
    if (!a.startsWith("-") || a === "-") continue; // pattern or path
    if (a === "-e") {
      i++; // the next token is the pattern, even if it starts with "-"
      continue;
    }
    if (/^-[ABCm]\d+$/.test(a)) continue;
    if (/^-[ABCm]$/.test(a)) {
      if (!/^\d+$/.test(args[i + 1] ?? "")) return `"${a}" needs a number`;
      i++;
      continue;
    }
    if (a.startsWith("--")) {
      if (GREP_LONG.has(a) || GREP_VALUE_LONG.some((p) => a.startsWith(p) && a.length > p.length)) continue;
      return `grep flag "${a}" is not allowed (long flags must be spelled out in full)`;
    }
    const m = a.match(/^-([A-Za-z]*?)((?:[ABCm]\d+)?)$/); // e.g. -rnw, -nC2
    const bad = m ? [...m[1]].find((c) => !GREP_SHORT.has(c)) : a;
    if (bad) return `grep flag "${m ? `-${bad}` : a}" (in "${a}") is not allowed`;
  }
  return null;
}

const GH_READ_VERBS = new Set(["view", "list", "diff", "checks", "status"]);
const GH_API_FORBIDDEN = ["-X", "--method", "-f", "-F", "--field", "--raw-field", "--input"];

/** researcher only: read-only gh. */
function checkGh(argv) {
  const [, noun, verb] = argv;
  if (argv.some((a) => a === "--web" || a === "-w" || a.startsWith("--web="))) return "gh --web opens a browser";
  if (noun === "api") {
    const bad = argv.find((a) => GH_API_FORBIDDEN.some((f) => a === f || a.startsWith(`${f}=`) || (f.length === 2 && a.startsWith(f))));
    return bad ? `gh api "${bad}" can send data or change the method; only GET reads are allowed` : null;
  }
  return GH_READ_VERBS.has(verb) ? null : `gh ${noun ?? ""} ${verb ?? ""} is not a read-only command (view, list, diff, checks, status, api GET)`;
}
const ALLOWED_ENV = new Set(["TESTCONTAINERS_RYUK_DISABLED=true"]);

const depcruiseCache = new Map();
function depcruiseTokens(root) {
  if (depcruiseCache.has(root)) return depcruiseCache.get(root);
  const map = JSON.parse(readFileSync(resolve(root, ".claude/skills/pr-self-review/skill-map.json"), "utf8"));
  const check = map.checks.find((c) => c.id === "onion-layer");
  const t = tokenize(check.command);
  if (t.error) throw new Error(`skill-map onion-layer command: ${t.error}`);
  depcruiseCache.set(root, t.tokens);
  return t.tokens;
}

const ALLOWED_SUMMARY =
  "git status|diff|log|show|blame|ls-files|merge-base|rev-parse · grep / git grep (read-only flags, long ones spelled out) · ls · " +
  "researcher also: cat · wc · head · tail (no -f) · gh <noun> view|list|diff|checks|status · gh api (GET only) · the onion-layer depcruise command from skill-map (in server/) · " +
  "pnpm typecheck|lint|test · pnpm exec tsc --noEmit … · pnpm exec vitest run … · npm run typecheck|test · npm test · " +
  "diff -r server/src/vendor/shared client/src/vendor/shared · docker info · optional `cd <module> && ` prefix and " +
  "TESTCONTAINERS_RYUK_DISABLED=true. No pipes, redirects, `;`, `$`, backticks, --fix, -u, installs.";

/** Returns null when argv (already tokenized, run in ROOT/<module>) is an allowed read/check command, else a reason. */
export function checkArgv(argv, { module = "", root = ROOT, research = false } = {}) {
  argv = [...argv];
  while (argv.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(argv[0])) {
    const env = argv.shift();
    if (!ALLOWED_ENV.has(env)) return `environment assignment "${env}" is not allowed`;
  }
  if (!argv.length) return "empty command";
  if (argv.some((a) => typeof a !== "string")) return "only one `cd <module> && ` prefix is allowed";
  const bad = argv.find((a) => FORBIDDEN_FLAGS.has(a) || FORBIDDEN_FLAG_PREFIXES.some((p) => a.startsWith(p)));
  const [cmd, a1, a2] = argv;

  if (cmd === "ls") return null;
  // Search: this Claude Code build may ship without Grep/Glob tools, so agents search through Bash.
  if (cmd === "grep") return checkGrepArgs(argv.slice(1));
  if (cmd === "git" && a1 === "grep") return checkGrepArgs(argv.slice(2));
  if (research) {
    if (["cat", "wc", "head"].includes(cmd)) return bad ? `flag "${bad}" is not allowed` : null;
    if (cmd === "tail") return argv.some((a) => /^-[^-]*[fF]/.test(a) || a.startsWith("--follow")) ? "tail -f never ends" : null;
    if (cmd === "gh") return checkGh(argv);
  }
  if (cmd === "docker") return argv.length === 2 && a1 === "info" ? null : "only `docker info`";
  if (cmd === "diff")
    return module === "" && argv.join(" ") === "diff -r server/src/vendor/shared client/src/vendor/shared"
      ? null
      : "only `diff -r server/src/vendor/shared client/src/vendor/shared` from the repo root";
  if (cmd === "pnpm" && a1 === "exec" && a2 === "depcruise") {
    const want = depcruiseTokens(root);
    if (argv.length !== want.length || argv.some((a, i) => a !== want[i]))
      return "depcruise must be exactly the onion-layer command from skill-map.json";
    return module === "server" ? null : "run depcruise from server/: `cd server && <command>`";
  }
  if (bad) return `flag "${bad}" can write files, start servers or load other config`;
  if (cmd === "git") return GIT_READ.has(a1) ? null : `git ${a1 ?? ""} is not a read-only subcommand`;
  if (cmd === "pnpm") {
    if (["typecheck", "lint", "test"].includes(a1)) return null;
    if (a1 === "exec" && a2 === "tsc") return argv.includes("--noEmit") ? null : "tsc needs --noEmit";
    if (a1 === "exec" && a2 === "vitest") return argv[3] === "run" ? null : "use `vitest run` (no watch mode)";
    return `pnpm ${a1 ?? ""} is not allowed`;
  }
  if (cmd === "npm") {
    if (a1 === "test" || (a1 === "run" && ["typecheck", "test"].includes(a2))) return null;
    return `npm ${a1 ?? ""} is not allowed`;
  }
  return `"${cmd}" is not on the allowlist`;
}

function moduleOf(dir, root) {
  const rel = relative(root, dir);
  if (rel === "") return "";
  return MODULES.includes(rel) ? rel : null;
}

/** Returns null when the Bash command is allowed for the profile, else a reason. */
export function checkBash(command, { profile, cwd = ROOT, root = rootFor(cwd) } = {}) {
  if (!["readonly-bash", "test-bash", "research-bash"].includes(profile)) return `unknown profile "${profile}"`;
  if (typeof command !== "string" || !command.trim()) return "empty command";
  const t = tokenize(command);
  if (t.error) return t.error;
  let tokens = t.tokens;
  let dir = resolve(cwd);

  const andAt = tokens.indexOf(AND);
  if (andAt !== -1) {
    if (andAt !== 2 || tokens[0] !== "cd" || tokens.indexOf(AND, andAt + 1) !== -1)
      return "`&&` is only allowed as a single `cd <module> && <command>` prefix";
    dir = resolve(dir, tokens[1]);
    tokens = tokens.slice(3);
  }
  const module = moduleOf(dir, root);
  if (module === null) return `cd target must be the repo root or one of ${MODULES.join(", ")}`;

  if (profile === "test-bash" && tokens[0] === "node" && tokens[1] && resolve(dir, tokens[1]) === resolve(root, ".claude/agents/hooks/mutate.mjs"))
    return null; // mutate.mjs validates its own file and test command (it imports checkArgv)

  return checkArgv(tokens, { module, root, research: profile === "research-bash" });
}

// ---------- write-scope globs ----------
function globToRegExp(glob) {
  let re = "";
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === "*" && glob[i + 1] === "*") {
      re += glob[i + 2] === "/" ? "(?:.*/)?" : ".*";
      i += glob[i + 2] === "/" ? 2 : 1;
    } else if (c === "*") re += "[^/]*";
    else if (c === "?") re += "[^/]";
    else if (c === "{") re += "(?:";
    else if (c === "}") re += ")";
    else if (c === "," ) re += "|";
    else re += c.replace(/[.+^$()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`^${re}$`);
}

export const PATH_PROFILES = {
  "test-paths": {
    include: [
      "client/src/**/*.test.{ts,tsx}",
      "client/src/test/**",
      "server/test/**",
      "reviewer-core/test/**",
      "mcp/test/**",
      "e2e/specs/*.flow.json",
    ],
    exclude: [],
  },
  "doc-paths": {
    include: ["docs/**", "server/docs/**", "client/docs/**", "reviewer-core/docs/**", "e2e/docs/**"],
    exclude: ["docs/agent-prompts/**"],
  },
};

/** Returns null when filePath may be written under the profile, else a reason. */
export function checkPath(filePath, profile, { root } = {}) {
  const p = PATH_PROFILES[profile];
  if (!p) return `unknown profile "${profile}"`;
  if (typeof filePath !== "string" || !filePath) return "no file_path";
  const abs = isAbsolute(filePath) ? resolve(filePath) : resolve(root ?? ROOT, filePath);
  root ??= rootFor(abs);
  const rel = relative(root, abs).split(sep).join("/");
  if (!rel || rel.startsWith("..") || isAbsolute(rel)) return `${filePath} is outside the repository`;
  const ok = p.include.some((g) => globToRegExp(g).test(rel)) && !p.exclude.some((g) => globToRegExp(g).test(rel));
  return ok ? null : `${rel} is outside this agent's write scope (${p.include.join(", ")}${p.exclude.length ? `; not ${p.exclude.join(", ")}` : ""})`;
}

// ---------- Agent tool: researcher only ----------
/** `Agent(type)` lists are ignored in subagents, so the allowed type is enforced here. */
export function checkAgent(toolInput) {
  const type = toolInput?.subagent_type;
  return type === "researcher"
    ? null
    : `this agent may spawn only \`researcher\` subagents (got "${type ?? "general-purpose (no type)"}"). Ask the main session for anything else.`;
}

// ---------- hook entry point ----------
function main() {
  const profile = process.argv[2];
  const block = (msg) => {
    process.stderr.write(`guard(${profile}): blocked — ${msg}\n`);
    process.exit(2);
  };
  let input;
  try {
    input = JSON.parse(readFileSync(0, "utf8"));
  } catch {
    block("could not read the hook payload");
  }
  try {
    if (profile === "agent-researcher") {
      const reason = checkAgent(input?.tool_input);
      if (reason) block(reason);
    } else if (profile in PATH_PROFILES) {
      const reason = checkPath(input?.tool_input?.file_path ?? input?.tool_input?.notebook_path, profile);
      if (reason) block(`${reason}. Report what you need written instead of working around this.`);
    } else {
      const reason = checkBash(input?.tool_input?.command, { profile, cwd: input?.cwd || ROOT });
      if (reason) block(`${reason}. Allowed: ${ALLOWED_SUMMARY}`);
    }
  } catch (e) {
    block(`guard error: ${e.message}`);
  }
  process.exit(0);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main();
