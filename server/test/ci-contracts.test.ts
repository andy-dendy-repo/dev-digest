import { describe, it, expect } from 'vitest';
import {
  CiExportInput,
  CiResultArtifact,
  CiPreview,
  AgentCiOverview,
  CiRefreshResult,
} from '@devdigest/shared';

/** Export-to-CI (SPEC-04, T1): contract shapes and validation edges. */

describe('CiExportInput', () => {
  it('accepts owner/name repos and applies defaults', () => {
    const r = CiExportInput.parse({ repo: 'acme/my-repo.js_1' });
    expect(r.triggers).toEqual(['opened', 'synchronize', 'reopened']);
    expect(r.target).toBe('gha');
  });

  it.each(['acme', 'acme/', '/api', 'acme/api/extra', 'ac me/api', 'acme/api\nx', 'acme/ap$i', ''])(
    'rejects malformed repo %j',
    (repo) => {
      expect(CiExportInput.safeParse({ repo }).success).toBe(false);
    },
  );

  it('restricts triggers to the closed enum and requires at least one', () => {
    expect(CiExportInput.safeParse({ repo: 'a/b', triggers: ['opened', 'push'] }).success).toBe(false);
    expect(CiExportInput.safeParse({ repo: 'a/b', triggers: [] }).success).toBe(false);
    expect(CiExportInput.safeParse({ repo: 'a/b', triggers: ['synchronize'] }).success).toBe(true);
  });

  it('caps edited files: 64 entries, path 300 chars, contents 100_000 chars', () => {
    const f = (path = 'a.yml', contents = 'x') => ({ path, contents });
    const ok = (files: unknown) => CiExportInput.safeParse({ repo: 'a/b', files }).success;
    expect(ok(Array.from({ length: 64 }, () => f()))).toBe(true);
    expect(ok(Array.from({ length: 65 }, () => f()))).toBe(false);
    expect(ok([f('p'.repeat(300))])).toBe(true);
    expect(ok([f('p'.repeat(301))])).toBe(false);
    expect(ok([f('a', 'c'.repeat(100_000))])).toBe(true);
    expect(ok([f('a', 'c'.repeat(100_001))])).toBe(false);
  });
});

describe('CiResultArtifact identity fields', () => {
  const base = {
    verdict: 'passed',
    counts: { critical: 0, warning: 0, suggestion: 0 },
    agent: 'sec',
    findings_count: 0,
    cost_usd: 0,
  };
  const parse = (extra: object) => CiResultArtifact.safeParse({ ...base, ...extra });

  it('keeps identity fields optional (old artifacts still parse)', () => {
    const r = parse({});
    // Guard against the base fixture drifting from the real contract.
    expect(r.success, JSON.stringify(r)).toBe(true);
  });

  it('accepts a full identity with a 40-hex head_sha', () => {
    const r = parse({ repository: 'acme/api', repository_id: 1, run_id: 2, head_sha: 'a'.repeat(40) });
    expect(r.success).toBe(true);
  });

  it.each(['a'.repeat(39), 'a'.repeat(41), 'A'.repeat(40), 'g'.repeat(40)])('rejects head_sha %s', (head_sha) => {
    expect(parse({ head_sha }).success).toBe(false);
  });

  it('rejects non-positive ids and an empty repository', () => {
    expect(parse({ run_id: 0 }).success).toBe(false);
    expect(parse({ repository_id: -1 }).success).toBe(false);
    expect(parse({ repository: '' }).success).toBe(false);
  });
});

describe('CI response shapes', () => {
  it('CiPreview requires files, agent_slug, fail_on, secrets and workflow_version', () => {
    const valid = {
      files: [{ path: 'a.yml', contents: 'x' }],
      agent_slug: 'sec',
      fail_on: 'critical',
      secrets: [{ name: 'K', status: 'auto' }],
      workflow_version: 1,
    };
    const r = CiPreview.safeParse(valid);
    expect(r.success, JSON.stringify(r)).toBe(true);
    expect(CiPreview.safeParse({ ...valid, secrets: [{ name: 'K', status: 'bogus' }] }).success).toBe(false);
    const { workflow_version: _w, ...missing } = valid;
    expect(CiPreview.safeParse(missing).success).toBe(false);
  });

  it('AgentCiOverview requires installations, runs and active_repos', () => {
    expect(AgentCiOverview.safeParse({ installations: [], runs: [], active_repos: 0 }).success).toBe(true);
    expect(AgentCiOverview.safeParse({ installations: [], runs: [] }).success).toBe(false);
  });

  it('CiRefreshResult accepts a typed rejection reason and refuses unknown ones', () => {
    const item = (reason: string) => ({
      ingested: 1,
      known: 0,
      rejected: [{ repo: 'a/b', github_run_id: 3, reason }],
      failed: [{ repo: 'a/b', message: 'boom' }],
    });
    expect(CiRefreshResult.safeParse(item('repository_mismatch')).success).toBe(true);
    expect(CiRefreshResult.safeParse(item('because')).success).toBe(false);
  });
});
