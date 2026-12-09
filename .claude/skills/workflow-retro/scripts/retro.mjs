#!/usr/bin/env node
// workflow-retro: cost and shape of one Claude Code session, read from its JSONL transcripts.
//
//   node retro.mjs [--session <id|latest>] [--deep] [--json] [--project-dir <dir>] [--idle-gap <min>]
//
// latest (default): the newest transcript that is not the session running this script
// (CLAUDE_CODE_SESSION_ID), so a retro typed in a fresh session measures the previous run.
// Duration is active time: gaps longer than --idle-gap minutes (default 10) between events are
// dropped, so waiting for the user or an overnight pause doesn't count.
// quick (default): the main session transcript only — what the parent sees.
// --deep: also every subagent transcript under <session>/subagents/ (nested ones included);
//         the parent's own usage does not include its children's tokens.
// Read-only: it never writes. Dependency-free.
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";

const args = process.argv.slice(2);
const flag = (n) => args.includes(n);
const opt = (n) => {
  const i = args.indexOf(n);
  if (i < 0) return undefined;
  const v = args[i + 1];
  if (v === undefined || v.startsWith("--")) fail(`${n} needs a value`);
  return v;
};
const idleGapMs = Number(opt("--idle-gap") ?? 10) * 60_000;
if (!(idleGapMs > 0)) fail("--idle-gap must be a positive number of minutes");

const projectDir =
  opt("--project-dir") ?? join(homedir(), ".claude/projects", process.cwd().replace(/[^A-Za-z0-9]/g, "-"));
if (!existsSync(projectDir)) fail(`no transcripts at ${projectDir} (pass --project-dir)`);

let session = opt("--session") ?? "latest";
if (session === "latest") {
  const current = process.env.CLAUDE_CODE_SESSION_ID;
  const files = readdirSync(projectDir)
    .filter((f) => f.endsWith(".jsonl") && basename(f, ".jsonl") !== current)
    .map((f) => ({ f, t: statSync(join(projectDir, f)).mtimeMs }))
    .sort((a, b) => b.t - a.t);
  if (!files.length) fail("no session transcripts");
  session = basename(files[0].f, ".jsonl");
}
const mainFile = join(projectDir, `${session}.jsonl`);
if (!existsSync(mainFile)) fail(`no transcript ${mainFile}`);

function fail(msg) {
  process.stderr.write(`workflow-retro: ${msg}\n`);
  process.exit(1);
}

/** Summarise one transcript: usage deduped by message id, tool calls, files read, time span. */
function summarise(file, label, meta = {}) {
  const byMsg = new Map();
  const tools = new Map();
  const reads = new Set();
  let first = null;
  let last = null;
  const times = [];
  for (const line of readFileSync(file, "utf8").split("\n")) {
    if (!line.trim()) continue;
    let d;
    try {
      d = JSON.parse(line);
    } catch {
      continue;
    }
    if (d.timestamp) {
      const t = Date.parse(d.timestamp);
      if (!Number.isNaN(t)) {
        times.push(t);
        first = first === null ? t : Math.min(first, t);
        last = last === null ? t : Math.max(last, t);
      }
    }
    if (d.type !== "assistant" || !d.message) continue;
    const m = d.message;
    if (m.usage) byMsg.set(m.id ?? d.uuid, { usage: m.usage, model: m.model });
    for (const c of Array.isArray(m.content) ? m.content : []) {
      if (c.type !== "tool_use") continue;
      const key = `${c.id}`;
      if (tools.has(key)) continue;
      tools.set(key, c.name);
      const p = c.input?.file_path;
      if (c.name === "Read" && typeof p === "string") reads.add(p);
    }
  }
  const u = { input: 0, cacheWrite: 0, cacheRead: 0, output: 0 };
  const models = new Set();
  for (const { usage, model } of byMsg.values()) {
    u.input += usage.input_tokens ?? 0;
    u.cacheWrite += usage.cache_creation_input_tokens ?? 0;
    u.cacheRead += usage.cache_read_input_tokens ?? 0;
    u.output += usage.output_tokens ?? 0;
    if (model && model !== "<synthetic>") models.add(model);
  }
  const toolCounts = {};
  for (const name of tools.values()) toolCounts[name] = (toolCounts[name] ?? 0) + 1;
  return {
    label,
    agentType: meta.agentType ?? "main",
    depth: meta.spawnDepth ?? 0,
    model: meta.model ?? [...models].join(", "),
    turns: byMsg.size,
    toolCalls: tools.size,
    toolCounts,
    ...u,
    start: first,
    end: last,
    durationS: activeSeconds(times),
    reads: [...reads],
  };
}

/** Sum of gaps between consecutive events, skipping gaps longer than the idle threshold. */
function activeSeconds(times) {
  times.sort((a, b) => a - b);
  let ms = 0;
  for (let i = 1; i < times.length; i++) {
    const gap = times[i] - times[i - 1];
    if (gap <= idleGapMs) ms += gap;
  }
  return Math.round(ms / 1000);
}

const rows = [summarise(mainFile, "main")];
const subDir = join(projectDir, session, "subagents");
if (flag("--deep") && existsSync(subDir)) {
  for (const f of readdirSync(subDir).filter((f) => f.endsWith(".jsonl")).sort()) {
    const id = basename(f, ".jsonl");
    const metaFile = join(subDir, `${id}.meta.json`);
    let meta = {};
    try {
      meta = JSON.parse(readFileSync(metaFile, "utf8"));
    } catch {}
    rows.push(summarise(join(subDir, f), meta.description ?? id, meta));
  }
}

// Peak concurrency of subagents: max overlap of their [start, end] spans.
const events = [];
for (const r of rows.slice(1)) if (r.start !== null) events.push([r.start, 1], [r.end, -1]);
events.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
let cur = 0;
let peak = 0;
for (const [, d] of events) peak = Math.max(peak, (cur += d));

const total = rows.reduce(
  (t, r) => {
    for (const k of ["turns", "toolCalls", "input", "cacheWrite", "cacheRead", "output"]) t[k] += r[k];
    return t;
  },
  { turns: 0, toolCalls: 0, input: 0, cacheWrite: 0, cacheRead: 0, output: 0 },
);
const wall = rows[0].durationS;

// Signals for the retro (heuristics, not verdicts).
const readers = new Map();
for (const r of rows) for (const p of r.reads) readers.set(p, [...(readers.get(p) ?? []), r.label]);
const sharedReads = [...readers.entries()].filter(([, who]) => who.length >= 2).sort((a, b) => b[1].length - a[1].length);
const inputOf = (r) => r.input + r.cacheWrite + r.cacheRead;
const heavy = rows
  .slice(1)
  .filter((r) => inputOf(r) > 0.25 * (inputOf(total) || 1))
  .map((r) => r.label);
const cacheHit = inputOf(total) ? total.cacheRead / inputOf(total) : 0;

const report = {
  session,
  mode: flag("--deep") ? "deep" : "quick",
  activeS: wall,
  subagents: rows.length - 1,
  peakConcurrency: peak,
  total,
  cacheHitRatio: Number(cacheHit.toFixed(2)),
  rows: rows.map(({ reads, start, end, ...r }) => r),
  signals: {
    filesReadByManyAgents: sharedReads.slice(0, 10).map(([p, who]) => ({ file: p, agents: who })),
    heavyAgents: heavy,
  },
};

if (flag("--json")) {
  process.stdout.write(JSON.stringify(report, null, 2) + "\n");
  process.exit(0);
}

const k = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(2)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}k` : `${n}`);
const out = [];
out.push(`# workflow-retro — session ${session} (${report.mode})`);
out.push("");
out.push(
  `Active time ${Math.round(wall / 60)} min (idle gaps > ${idleGapMs / 60_000} min dropped) · subagents ${report.subagents} · peak concurrency ${peak} · ` +
    `tool calls ${total.toolCalls} · cache hit ${(cacheHit * 100).toFixed(0)}%`,
);
if (report.mode === "quick") out.push("", "_Quick mode: subagent tokens are not included. Re-run with `--deep`._");
out.push("");
out.push("| Agent | Type | Depth | Model | Turns | Tools | Input | Cache write | Cache read | Output | Duration |");
out.push("|---|---|---|---|---|---|---|---|---|---|---|");
for (const r of [...rows, { label: "**total**", agentType: "", depth: "", model: "", ...total, durationS: wall }])
  out.push(
    `| ${r.label} | ${r.agentType} | ${r.depth} | ${r.model} | ${r.turns} | ${r.toolCalls} | ${k(r.input)} | ` +
      `${k(r.cacheWrite)} | ${k(r.cacheRead)} | ${k(r.output)} | ${Math.round(r.durationS / 60)} min |`,
  );
out.push("");
const topTools = Object.entries(
  rows.reduce((acc, r) => {
    for (const [n, c] of Object.entries(r.toolCounts)) acc[n] = (acc[n] ?? 0) + c;
    return acc;
  }, {}),
)
  .sort((a, b) => b[1] - a[1])
  .slice(0, 8);
out.push(`Top tools: ${topTools.map(([n, c]) => `${n} ${c}`).join(" · ") || "none"}`);
out.push("");
out.push("## Signals");
out.push(
  sharedReads.length
    ? `- Files read by 2+ agents (duplicated context → pass or preload once):\n` +
        sharedReads
          .slice(0, 10)
          .map(([p, who]) => `  - \`${p}\` — ${who.length}: ${who.join(", ")}`)
          .join("\n")
    : "- No file was read by more than one agent.",
);
out.push(
  heavy.length
    ? `- Agents with >25% of all input tokens (split the role or narrow its context): ${heavy.join(", ")}`
    : "- No single subagent dominates input tokens.",
);
out.push(`- Peak concurrency ${peak}${peak > 3 ? " — consider lowering parallelism if rate limits or cost spiked" : ""}.`);
process.stdout.write(out.join("\n") + "\n");
