import { describe, it, expect } from 'vitest';
import { AgentManifest } from '@devdigest/shared';
import type { Agent, Skill } from '@devdigest/shared';
import { ValidationError } from '../src/platform/errors.js';
import {
  slugify,
  skillFiles,
  buildManifest,
  buildWorkflow,
  buildMemoryFile,
  buildBundle,
  editablePaths,
  applyEdits,
} from '../src/modules/ci/generate.js';

/** T6 (specs/export-to-ci.plan.md) — AC-23, 51, 53-57, 59-73 (+ G3 R3). */

const CHECKOUT = 'actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1';
const SETUP_NODE = 'actions/setup-node@8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce # v7.2.0';
const UPLOAD = 'actions/upload-artifact@cf430e030ddbb5b0abf93d22962f4752f3646cd9 # v7.0.2';

const agent: Agent = {
  id: 'a1',
  name: 'Security Reviewer',
  description: 'd',
  provider: 'openrouter',
  model: 'deepseek/deepseek-v4-flash',
  system_prompt: 'You review code for security issues.',
  enabled: true,
  version: 3,
  strategy: 'single-pass',
  ci_fail_on: 'warning',
  repo_intel: true,
};

function skill(name: string, body: string): Skill {
  return {
    id: `id-${name}`,
    name,
    description: '',
    type: 'rubric',
    source: 'manual',
    body,
    enabled: true,
    version: 1,
  } as Skill;
}

const skills = [skill('Pr Quality', 'Rubric A'), skill('sql-injection', 'Rubric B')];
const learnings = [
  { content: 'Prefer early returns', confidence: 0.9, created_at: '2026-12-01T10:00:00.000Z' },
  { content: 'No console.log', confidence: 0.5, created_at: '2026-12-02T10:00:00.000Z' },
];
const RUNNER = 'console.log("runner bundle");\n';

function bundle(over: Partial<Parameters<typeof buildBundle>[0]> = {}) {
  return buildBundle({
    agent,
    skills,
    learnings,
    agentSlug: 'security-reviewer',
    triggers: ['opened', 'synchronize'],
    postAs: 'github_review',
    runnerBundle: RUNNER,
    ...over,
  });
}
const byPath = <T extends { path: string }>(files: T[], p: string): T =>
  files.find((f) => f.path === p)!;
const WF = '.github/workflows/devdigest-review.yml';

/** Bodies of every `run:` step (inline or block scalar). */
function runScripts(wf: string): string[] {
  const lines = wf.split('\n');
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const m = /^(\s*)(?:- )?run:\s*(.*)$/.exec(lines[i]!);
    if (!m) continue;
    const indent = m[1]!.length;
    if (/^[|>]/.test(m[2]!)) {
      const body: string[] = [];
      for (let j = i + 1; j < lines.length; j++) {
        const l = lines[j]!;
        if (l.trim() !== '' && l.length - l.trimStart().length <= indent) break;
        body.push(l);
      }
      out.push(body.join('\n'));
    } else out.push(m[2]!);
  }
  return out;
}

describe('slugify', () => {
  it('normalises to lowercase [a-z0-9._-], trims, and falls back', () => {
    expect(slugify('Security Reviewer')).toBe('security-reviewer');
    expect(slugify('My_Agent.v2')).toBe('my_agent.v2');
    expect(slugify('  --Foo   Bar!! ')).toBe('foo-bar');
    expect(slugify('!!!')).toBe('agent');
    expect(slugify('', 'skill')).toBe('skill');
    expect(slugify('???', 'skill')).toBe('skill');
    // every non-fallback result satisfies the runner's slug pattern
    expect(slugify('A b/c')).toMatch(/^[A-Za-z0-9][A-Za-z0-9._-]*$/);
  });
});

describe('skillFiles', () => {
  it('keeps order and body, and refuses a slug collision naming both skills (AC-53, AC-54)', () => {
    const files = skillFiles(skills);
    expect(files.map((f) => f.slug)).toEqual(['pr-quality', 'sql-injection']);
    expect(files[0]!.path).toBe('.devdigest/skills/pr-quality.md');
    expect(files[0]!.contents).toBe('Rubric A');

    const clash = () => skillFiles([skill('Code Review', 'x'), skill('code-review', 'y')]);
    expect(clash).toThrow(ValidationError);
    expect(clash).toThrow(/Code Review/);
    expect(clash).toThrow(/code-review/);
  });
});

describe('buildBundle — files', () => {
  it('lists files in the exact AC-23 order with the right editable flags', () => {
    const files = bundle();
    expect(files.map((f) => f.path)).toEqual([
      '.devdigest/agents/security-reviewer.yaml',
      '.devdigest/skills/pr-quality.md',
      '.devdigest/skills/sql-injection.md',
      '.devdigest/memory.jsonl',
      '.devdigest/runner/index.js',
      '.devdigest/runner/package.json',
      WF,
    ]);
    expect(files.map((f) => f.editable)).toEqual([true, true, true, false, false, false, true]);
    expect(editablePaths(files).sort()).toEqual(
      [files[0]!, files[1]!, files[2]!, files[6]!].map((f) => f.path).sort(),
    );
  });

  it('with no skills has no skill files and an empty manifest skill list', () => {
    const files = bundle({ skills: [] });
    expect(files.some((f) => f.path.startsWith('.devdigest/skills/'))).toBe(false);
    const m = JSON.parse(byPath(files, '.devdigest/agents/security-reviewer.yaml').contents);
    expect(m.skills).toEqual([]);
  });

  it('ships the runner as-is and package.json exactly {"type":"module"} (AC-57)', () => {
    const files = bundle();
    const runner = byPath(files, '.devdigest/runner/index.js');
    expect(runner.contents).toBe(RUNNER);
    expect(runner.bundled).toBe(true);
    expect(runner.size_bytes).toBe(Buffer.byteLength(RUNNER));
    expect(byPath(files, '.devdigest/runner/package.json').contents).toBe('{"type":"module"}');
  });

  it('memory.jsonl has one {content,confidence,created_at} object per learning, empty when none (AC-56)', () => {
    const lines = buildMemoryFile(learnings).trimEnd().split('\n');
    expect(lines).toHaveLength(2);
    expect(JSON.parse(lines[0]!)).toEqual(learnings[0]);
    expect(Object.keys(JSON.parse(lines[1]!))).toEqual(['content', 'confidence', 'created_at']);
    expect(buildMemoryFile([])).toBe('');
    expect(byPath(bundle({ learnings: [] }), '.devdigest/memory.jsonl').contents).toBe('');
  });

  it('writes no secret-like value; only the two secrets.* references (AC-61)', () => {
    const files = bundle();
    for (const f of files.filter((x) => x.path !== '.devdigest/runner/index.js')) {
      expect(f.contents).not.toMatch(/sk-or-[A-Za-z0-9_-]{8,}|ghp_[A-Za-z0-9]{10,}|github_pat_/);
      for (const ref of f.contents.match(/\$\{\{\s*secrets\.[^}]*\}\}/g) ?? []) {
        expect(f.path).toBe(WF);
        expect(ref).toMatch(/secrets\.(OPENROUTER_API_KEY|GITHUB_TOKEN)\s*\}\}$/);
      }
    }
  });
});

describe('buildManifest (Q3: pretty JSON in .yaml)', () => {
  it('is pretty-printed JSON that passes strict AgentManifest and keeps skills order and ci_fail_on (AC-51)', () => {
    const text = buildManifest(agent, ['pr-quality', 'sql-injection']);
    expect(text.endsWith('\n')).toBe(true);
    const parsed = JSON.parse(text);
    expect(text).toBe(JSON.stringify(parsed, null, 2) + '\n');
    expect(Object.keys(parsed)).toEqual([
      'name',
      'provider',
      'model',
      'system_prompt',
      'skills',
      'strategy',
      'ci_fail_on',
    ]);
    expect(AgentManifest.strict().safeParse(parsed).success).toBe(true);
    expect(parsed).toMatchObject({
      name: 'Security Reviewer',
      provider: 'openrouter',
      model: 'deepseek/deepseek-v4-flash',
      system_prompt: agent.system_prompt,
      skills: ['pr-quality', 'sql-injection'],
      strategy: 'single-pass',
      ci_fail_on: 'warning',
    });
  });
});

describe('applyEdits (AC-59, AC-60)', () => {
  const files = bundle();
  const MANIFEST = '.devdigest/agents/security-reviewer.yaml';
  const validManifest = {
    name: 'Security Reviewer',
    provider: 'openrouter',
    model: 'm/x',
    system_prompt: 'p',
    skills: [],
  };

  it('replaces editable files and leaves the rest untouched, in order', () => {
    const out = applyEdits(files, [
      { path: WF, contents: '# edited\n' },
      { path: MANIFEST, contents: JSON.stringify(validManifest) },
    ]);
    expect(out.map((f) => f.path)).toEqual(files.map((f) => f.path));
    expect(byPath(out, WF).contents).toBe('# edited\n');
    expect(byPath(out, MANIFEST).contents).toBe(JSON.stringify(validManifest));
    expect(byPath(out, '.devdigest/memory.jsonl')).toEqual(byPath(files, '.devdigest/memory.jsonl'));
  });

  it('rejects an unknown or non-editable path, naming it', () => {
    for (const p of ['.github/workflows/evil.yml', '.devdigest/memory.jsonl', '../x']) {
      const run = () => applyEdits(files, [{ path: p, contents: 'x' }]);
      expect(run).toThrow(ValidationError);
      expect(run).toThrow(p);
    }
  });

  it('rejects a manifest edit that is not JSON, not strict, or not openrouter', () => {
    const bad = (contents: string) => () => applyEdits(files, [{ path: MANIFEST, contents }]);
    expect(bad('name: x\nmodel: y\n')).toThrow(ValidationError);
    expect(bad('name: x\nmodel: y\n')).toThrow(/JSON/);
    expect(bad(JSON.stringify({ ...validManifest, extra: 1 }))).toThrow(ValidationError);
    expect(bad(JSON.stringify({ ...validManifest, provider: 'openai' }))).toThrow(ValidationError);
  });
});

describe('generated workflow (AC-62..AC-73, R3)', () => {
  const wf = buildWorkflow({ triggers: ['opened', 'synchronize'], postAs: 'github_review' });

  it('starts with the version comment and is byte-identical for identical input (AC-72, AC-73)', () => {
    expect(wf.split('\n')[0]).toBe('# devdigest-workflow-version: 1');
    expect(wf).toBe(buildWorkflow({ triggers: ['opened', 'synchronize'], postAs: 'github_review' }));
    expect(byPath(bundle(), WF).contents).toBe(wf);
  });

  it('triggers only on pull_request with exactly the chosen, deduped, canonically ordered types (AC-62)', () => {
    expect(wf).not.toMatch(/pull_request_target/);
    expect(wf).toMatch(/^on:\n {2}pull_request:\n/m);
    const types = (w: string) =>
      /types:\s*\[([^\]]*)\]/
        .exec(w)![1]!
        .split(',')
        .map((s) => s.trim());
    expect(types(wf)).toEqual(['opened', 'synchronize']);
    expect(
      types(buildWorkflow({ triggers: ['reopened', 'opened', 'reopened'], postAs: 'none' })),
    ).toEqual(['opened', 'reopened']);
  });

  it('declares exactly contents: read and pull-requests: write (AC-63)', () => {
    expect(wf.match(/permissions:/g)).toHaveLength(1);
    const m = /^permissions:\n((?: {2}.+\n)+)/m.exec(wf);
    expect(m).not.toBeNull();
    const entries = m![1]!
      .trim()
      .split('\n')
      .map((l) => l.trim())
      .sort();
    expect(entries).toEqual(['contents: read', 'pull-requests: write']);
  });

  it('pins the three actions to the known SHAs and every uses: to 40-hex + version comment (AC-64)', () => {
    const uses = wf.match(/uses:.*$/gm)!;
    expect(uses).toHaveLength(3);
    for (const u of uses) expect(u).toMatch(/uses:\s*[\w.-]+\/[\w.-]+@[0-9a-f]{40} # v\d/);
    expect(wf).toContain(CHECKOUT);
    expect(wf).toContain(SETUP_NODE);
    expect(wf).toContain(UPLOAD);
  });

  it('has a single job with id and name devdigest-review and the fork guard (AC-65, AC-66)', () => {
    expect(wf).toMatch(/^jobs:\n {2}devdigest-review:\n/m);
    expect(wf.match(/^ {2}[\w-]+:\s*$/gm)!.filter((l) => !/^ {2}(pull_request|contents|pull-requests):/.test(l)))
      .toEqual(['  devdigest-review:']);
    expect(wf).toMatch(/^ {4}name: devdigest-review$/m);
    expect(wf).toMatch(
      /^ {4}if: github\.event\.pull_request\.head\.repo\.full_name == github\.repository$/m,
    );
  });

  it('checks out only the base sha into .devdigest-base without credentials, never the head (AC-67, AC-68)', () => {
    const refs = wf.match(/^\s*ref:.*$/gm)!;
    expect(refs).toHaveLength(1);
    expect(refs[0]).toMatch(/\$\{\{\s*github\.event\.pull_request\.base\.sha\s*\}\}/);
    expect(wf).toMatch(/path: \.devdigest-base/);
    expect(wf).toMatch(/persist-credentials: false/);
    expect(wf).not.toMatch(/head\.(ref|sha)|github\.head_ref|github\.sha/);
    expect(wf.match(/actions\/checkout@/g)).toHaveLength(1);
  });

  it('passes secrets and settings to the runner only through env (AC-69)', () => {
    expect(wf).toMatch(/OPENROUTER_API_KEY: \$\{\{\s*secrets\.OPENROUTER_API_KEY\s*\}\}/);
    expect(wf).toMatch(/GITHUB_TOKEN: \$\{\{\s*secrets\.GITHUB_TOKEN\s*\}\}/);
    expect(wf).toMatch(/DEVDIGEST_POST_AS: github_review$/m);
    expect(wf).toMatch(
      /DEVDIGEST_DIR: \$\{\{\s*github\.workspace\s*\}\}\/\.devdigest-base\/\.devdigest$/m,
    );
    expect(wf).toMatch(/PR_NUMBER: \$\{\{\s*github\.event\.pull_request\.number\s*\}\}/);
    expect(wf).toMatch(/node \.devdigest-base\/\.devdigest\/runner\/index\.js/);
    for (const p of ['github_review', 'pr_comment', 'none'] as const) {
      expect(buildWorkflow({ triggers: ['opened'], postAs: p })).toMatch(
        new RegExp(`DEVDIGEST_POST_AS: ${p}$`, 'm'),
      );
    }
  });

  it('uses no ${{ }} inside a run script and only allow-listed expressions elsewhere (AC-70, AC-61)', () => {
    const scripts = runScripts(wf);
    expect(scripts.length).toBeGreaterThan(0);
    for (const s of scripts) expect(s).not.toContain('${{');
    const allowed = new Set([
      'secrets.OPENROUTER_API_KEY',
      'secrets.GITHUB_TOKEN',
      'github.event.pull_request.base.sha',
      'github.event.pull_request.number',
      'github.workspace',
    ]);
    for (const e of wf.match(/\$\{\{[^}]*\}\}/g)!) {
      expect(allowed.has(e.slice(3, -2).trim())).toBe(true);
    }
  });

  it('uploads devdigest-result.json as devdigest-result with if: always() (AC-71)', () => {
    const idx = wf.indexOf('actions/upload-artifact@');
    const step = wf.slice(wf.lastIndexOf('- ', idx));
    expect(step).toMatch(/if: always\(\)/);
    expect(step).toMatch(/name: devdigest-result$/m);
    expect(step).toMatch(/path: devdigest-result\.json$/m);
    expect(step).toMatch(/if-no-files-found: ignore/);
  });

  it('skips gracefully when the base branch has no runner yet (R3)', () => {
    const script = runScripts(wf).find((s) => s.includes('runner/index.js'))!;
    expect(script).toBeDefined();
    const test = script.indexOf('.devdigest-base/.devdigest/runner/index.js');
    const run = script.indexOf('node .devdigest-base/.devdigest/runner/index.js');
    expect(test).toBeGreaterThanOrEqual(0);
    expect(test).toBeLessThan(run); // existence check precedes the run
    expect(script).toContain(
      '::notice::DevDigest is not installed on the base branch yet — skipping review',
    );
    expect(script).toMatch(/exit 0/);
  });
});
