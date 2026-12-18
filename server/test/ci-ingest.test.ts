import { describe, it, expect } from 'vitest';
import { classifyRun } from '../src/modules/ci/ingest.js';
import type { CiRejectReason } from '@devdigest/shared';

/** T7 (specs/export-to-ci.plan.md) — AC-79, 81-86, 90, 91 (+ Q4). */

const SHA = 'a'.repeat(40);
const installation = { repo: 'Acme/Widgets', repo_github_id: 4242 };
const AGENT = 'Security Reviewer';

const run = (over: Record<string, unknown> = {}) => ({
  id: 9001,
  headSha: SHA,
  conclusion: 'success' as string | null,
  htmlUrl: 'https://github.com/acme/widgets/actions/runs/9001',
  prNumbers: [17],
  repositoryFullName: 'acme/widgets',
  startedAt: '2026-12-18T10:00:00Z',
  ...over,
});

const artifact = (over: Record<string, unknown> = {}) => ({
  findings_count: 3,
  critical: 1,
  warning: 1,
  suggestion: 1,
  cost_usd: 0.0123,
  duration_ms: 42_000,
  agent: AGENT,
  version: '1',
  pr_number: 17,
  repository: 'acme/widgets', // case-insensitive vs installation.repo
  repository_id: 4242,
  run_id: 9001,
  head_sha: SHA,
  ...over,
});
const entry = (a: Record<string, unknown>) => ({ kind: 'entry' as const, text: JSON.stringify(a) });

const classify = (
  r: ReturnType<typeof run>,
  outcome: Parameters<typeof classifyRun>[1],
) => classifyRun(r, outcome, installation, AGENT);

function reason(res: ReturnType<typeof classifyRun>): CiRejectReason {
  if (res.kind !== 'reject') throw new Error(`expected reject, got ${res.kind}`);
  return res.reason;
}

describe('classifyRun — ignored conclusions (AC-79, Q4)', () => {
  it.each(['skipped', 'cancelled', 'timed_out', 'startup_failure', 'neutral', 'action_required', 'stale', null])(
    'ignores %s even with a valid artifact',
    (c) => {
      expect(classify(run({ conclusion: c }), entry(artifact())).kind).toBe('ignore');
      expect(classify(run({ conclusion: c }), { kind: 'none' }).kind).toBe('ignore');
    },
  );
});

describe('classifyRun — verdicts (AC-88, AC-91)', () => {
  it('success + valid artifact → passed, with counts, cost, duration, ran_at', () => {
    const res = classify(run(), entry(artifact()));
    expect(res.kind).toBe('record');
    if (res.kind !== 'record') return;
    expect(res.draft).toMatchObject({
      repo: 'acme/widgets',
      pr_number: 17,
      head_sha: SHA,
      github_run_id: 9001,
      github_url: 'https://github.com/acme/widgets/actions/runs/9001',
      verdict: 'passed',
      findings_count: 3,
      critical: 1,
      warning: 1,
      suggestion: 1,
      cost_usd: 0.0123,
      duration_ms: 42_000,
      ran_at: '2026-12-18T10:00:00Z',
    });
  });

  it('failure + valid artifact → changes_requested', () => {
    const res = classify(run({ conclusion: 'failure' }), entry(artifact()));
    expect(res.kind).toBe('record');
    if (res.kind === 'record') expect(res.draft.verdict).toBe('changes_requested');
  });

  it('failure without artifact → failed from the run record, no counts, no cost (AC-90)', () => {
    const res = classify(run({ conclusion: 'failure' }), { kind: 'none' });
    expect(res.kind).toBe('record');
    if (res.kind !== 'record') return;
    expect(res.draft).toMatchObject({
      repo: 'acme/widgets',
      pr_number: 17,
      head_sha: SHA,
      github_run_id: 9001,
      verdict: 'failed',
      findings_count: null,
      critical: null,
      warning: null,
      suggestion: null,
      cost_usd: null,
      duration_ms: null,
      ran_at: '2026-12-18T10:00:00Z',
    });
  });

  it('failure without artifact and without an associated PR → pr_mismatch', () => {
    expect(reason(classify(run({ conclusion: 'failure', prNumbers: [] }), { kind: 'none' }))).toBe(
      'pr_mismatch',
    );
  });

  it('uses the first associated PR number', () => {
    const res = classify(run({ prNumbers: [17, 99] }), entry(artifact()));
    expect(res.kind).toBe('record');
    expect(reason(classify(run({ prNumbers: [99, 17] }), entry(artifact())))).toBe('pr_mismatch');
  });
});

describe('classifyRun — invalid_artifact (AC-86)', () => {
  it('success without an artifact', () => {
    expect(reason(classify(run(), { kind: 'none' }))).toBe('invalid_artifact');
  });
  it('unreadable (expired, too large, bad zip) for success and for failure', () => {
    expect(reason(classify(run(), { kind: 'unreadable' }))).toBe('invalid_artifact');
    expect(reason(classify(run({ conclusion: 'failure' }), { kind: 'unreadable' }))).toBe(
      'invalid_artifact',
    );
  });
  it('entry that is not JSON or breaks the schema', () => {
    expect(reason(classify(run(), { kind: 'entry', text: 'not json' }))).toBe('invalid_artifact');
    expect(reason(classify(run(), entry(artifact({ findings_count: 'many' }))))).toBe(
      'invalid_artifact',
    );
    expect(reason(classify(run(), entry(artifact({ head_sha: 'abc' }))))).toBe('invalid_artifact');
  });
});

describe('classifyRun — identity checks (AC-81..AC-85)', () => {
  it.each(['repository', 'repository_id', 'head_sha', 'run_id'])(
    'artifact without %s → missing_identity',
    (field) => {
      const a = artifact();
      delete (a as Record<string, unknown>)[field];
      expect(reason(classify(run(), entry(a)))).toBe('missing_identity');
    },
  );

  it('repository name differs → repository_mismatch; case alone does not', () => {
    expect(reason(classify(run(), entry(artifact({ repository: 'acme/other' }))))).toBe(
      'repository_mismatch',
    );
    expect(classify(run(), entry(artifact({ repository: 'ACME/WIDGETS' }))).kind).toBe('record');
  });

  it('repository_id differs → repository_mismatch', () => {
    expect(reason(classify(run(), entry(artifact({ repository_id: 1 }))))).toBe(
      'repository_mismatch',
    );
  });

  it('no associated PR, or a different pr_number → pr_mismatch', () => {
    expect(reason(classify(run({ prNumbers: [] }), entry(artifact())))).toBe('pr_mismatch');
    expect(reason(classify(run(), entry(artifact({ pr_number: 18 }))))).toBe('pr_mismatch');
    expect(reason(classify(run(), entry(artifact({ pr_number: undefined }))))).toBe('pr_mismatch');
  });

  it('head_sha or run_id differs from GitHub’s record → run_mismatch', () => {
    expect(reason(classify(run(), entry(artifact({ head_sha: 'b'.repeat(40) }))))).toBe(
      'run_mismatch',
    );
    expect(reason(classify(run(), entry(artifact({ run_id: 1 }))))).toBe('run_mismatch');
  });

  it('agent name differs → agent_mismatch', () => {
    expect(reason(classify(run(), entry(artifact({ agent: 'Someone Else' }))))).toBe(
      'agent_mismatch',
    );
  });

  it('checks run in the spec order: identity, repository, pr, run, agent', () => {
    const all = { repository: 'x/y', pr_number: 1, head_sha: 'c'.repeat(40), run_id: 1, agent: 'Z' };
    expect(reason(classify(run(), entry(artifact(all))))).toBe('repository_mismatch');
    const noRepo = { pr_number: 1, head_sha: 'c'.repeat(40), run_id: 1, agent: 'Z' };
    expect(reason(classify(run(), entry(artifact(noRepo))))).toBe('pr_mismatch');
    const noPr = { head_sha: 'c'.repeat(40), run_id: 1, agent: 'Z' };
    expect(reason(classify(run(), entry(artifact(noPr))))).toBe('run_mismatch');
    expect(reason(classify(run(), entry(artifact({ agent: 'Z' }))))).toBe('agent_mismatch');
    const missing = { ...all };
    const a = artifact(missing);
    delete (a as Record<string, unknown>).run_id;
    expect(reason(classify(run(), entry(a)))).toBe('missing_identity');
  });
});
