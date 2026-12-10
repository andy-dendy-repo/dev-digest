import { describe, it, expect } from 'vitest';
import {
  Review,
  Finding,
  Intent,
  BlastRadius,
  BlastRadiusResponse,
  PrHistoryResponse,
  Risks,
  PrHistory,
  SmartDiff,
  Conformance,
  Onboarding,
  EvalRun,
  MemoryItem,
  RunTrace,
  RunStats,
  RunSummary,
  Settings,
  Repo,
  PrDetail,
  PrMeta,
  PrIntentRecord,
  PrIntentResponse,
  IntentSource,
  MissingContext,
  IntentClassification,
  LinkedRef,
  ProjectContextListing,
  PrBrief,
  PrBriefRecord,
  PrBriefResponse,
  PrBriefAnswer,
  ReviewFocusItem,
} from '@devdigest/shared';

/**
 * SPEC-02 T1 [TDD] — PR Brief contracts (AC-51, plus the shapes AC-24…AC-28, AC-42, AC-50, AC-88 rely on).
 */
const briefRecord = (over: Record<string, unknown> = {}) => ({
  summary: 'Adds rate limiting so one client cannot exhaust the pool.',
  intent: null,
  blast: null,
  risks: {
    risks: [{ kind: 'security', title: 'Key in config', explanation: 'e', severity: 'high', file_refs: ['src/config.ts:12'] }],
  },
  review_focus: [{ file: 'src/config.ts', line: 12, reason: 'Literal key' }],
  head_sha: 'a1b2c3d4',
  generated_at: '2026-12-10T10:00:00.000Z',
  provider: 'openai',
  model: 'gpt-4.1',
  tokens_in: 1200,
  tokens_out: 300,
  cost_usd: null,
  inputs: [
    { input: 'title', status: 'used', tokens: 10 },
    { input: 'intent', status: 'missing', reason: 'not_derived', tokens: 0 },
    { input: 'project_context', status: 'empty', tokens: 0 },
  ],
  spec_paths: [],
  dropped: { risks: 0, risk_refs: 0, review_focus: 0 },
  ...over,
});

describe('PrBrief* contracts', () => {
  it('PrBriefRecord round-trips with null intent/blast and no history', () => {
    const rec = PrBriefRecord.parse(briefRecord());
    expect(rec.intent).toBeNull();
    expect(rec.blast).toBeNull();
    expect(rec.history).toBeUndefined();
    expect(rec.cost_usd).toBeNull();
    expect(rec.review_focus).toEqual([{ file: 'src/config.ts', line: 12, reason: 'Literal key' }]);
    expect(PrBriefRecord.parse(JSON.parse(JSON.stringify(rec)))).toEqual(rec);
    // reason is optional/nullish, tokens is required on every input
    expect(PrBriefRecord.safeParse(briefRecord({ inputs: [{ input: 'title', status: 'used' }] })).success).toBe(false);
    expect(PrBriefRecord.safeParse(briefRecord({ inputs: [{ input: 'bogus', status: 'used', tokens: 1 }] })).success).toBe(false);
    expect(PrBriefRecord.safeParse(briefRecord({ inputs: [{ input: 'title', status: 'weird', tokens: 1 }] })).success).toBe(false);
  });

  it('PrBrief requires summary and review_focus', () => {
    const base = {
      summary: 's',
      intent: null,
      blast: null,
      risks: { risks: [] },
      review_focus: [],
    };
    expect(PrBrief.safeParse(base).success).toBe(true);
    const { summary: _s, ...noSummary } = base;
    expect(PrBrief.safeParse(noSummary).success).toBe(false);
    const { review_focus: _r, ...noFocus } = base;
    expect(PrBrief.safeParse(noFocus).success).toBe(false);
  });

  it('ReviewFocusItem rejects line 0', () => {
    expect(ReviewFocusItem.safeParse({ file: 'a.ts', line: 1, reason: 'r' }).success).toBe(true);
    expect(ReviewFocusItem.safeParse({ file: 'a.ts', line: 0, reason: 'r' }).success).toBe(false);
    expect(ReviewFocusItem.safeParse({ file: 'a.ts', line: 2.5, reason: 'r' }).success).toBe(false);
  });

  it('PrBriefResponse accepts each status', () => {
    for (const status of ['none', 'generating', 'ready', 'stale'] as const) {
      expect(PrBriefResponse.safeParse({ status, brief: null }).success, status).toBe(true);
    }
    expect(PrBriefResponse.safeParse({ status: 'ready', brief: briefRecord() }).success).toBe(true);
    expect(PrBriefResponse.safeParse({ status: 'bogus', brief: null }).success).toBe(false);
  });

  it('PrBriefAnswer accepts line 2.5 and 12 risks (no limits: validation runs after the call)', () => {
    const risk = { kind: 'k', title: 't'.repeat(500), explanation: 'e'.repeat(5000), severity: 'low', file_refs: ['a.ts'] };
    const parsed = PrBriefAnswer.safeParse({
      summary: 's'.repeat(5000),
      risks: Array.from({ length: 12 }, () => risk),
      review_focus: [{ file: 'a.ts', line: 2.5, reason: 'r' }],
    });
    expect(parsed.success).toBe(true);
    expect(PrBriefAnswer.safeParse({ summary: 's', risks: [] }).success).toBe(false);
  });
});

/**
 * Contract tests — parse/round-trip the fixtures from data.jsx/data2.jsx
 * so feature agents can rely on the schemas matching the prototype data.
 */
describe('AI contracts parse fixtures', () => {
  it('Review + Finding (data.jsx VERDICT/FINDINGS)', () => {
    const review = Review.parse({
      verdict: 'request_changes',
      summary: 'Two blockers before merge.',
      score: 61,
      findings: [
        {
          id: 'f1',
          severity: 'CRITICAL',
          category: 'security',
          title: 'Hardcoded Stripe secret key in commit',
          file: 'src/config.ts',
          start_line: 12,
          end_line: 12,
          rationale: 'Line 12 contains a literal `sk_live_` Stripe key.',
          suggestion: 'Move to env and rotate.',
          confidence: 0.98,
          kind: 'secret_leak',
        },
      ],
    });
    expect(review.findings).toHaveLength(1);
    expect(review.score).toBe(61);
  });

  it('lethal-trifecta Finding variant', () => {
    const f = Finding.parse({
      id: 'f2',
      severity: 'CRITICAL',
      category: 'security',
      title: 'Lethal trifecta',
      file: 'src/api/public/webhooks.ts',
      start_line: 61,
      end_line: 74,
      rationale: 'all three legs present',
      confidence: 0.79,
      kind: 'lethal_trifecta',
      trifecta_components: ['private_data_access', 'untrusted_input', 'exfil_path'],
      evidence: [{ component: 'untrusted_input', file: 'src/api/public/webhooks.ts', line: 61 }],
    });
    expect(f.trifecta_components).toContain('exfil_path');
  });

  it('Intent / BlastRadius / Risks / PrHistory', () => {
    expect(() =>
      Intent.parse({ intent: 'x', in_scope: ['a'], out_of_scope: ['b'] }),
    ).not.toThrow();
    expect(() =>
      BlastRadius.parse({
        changed_symbols: [{ name: 'rateLimit', file: 'a.ts', kind: 'function' }],
        downstream: [
          {
            symbol: 'rateLimit',
            callers: [{ name: 'publicRouter', file: 'b.ts', line: 23 }],
            endpoints_affected: ['GET /x'],
            crons_affected: ['c'],
          },
        ],
        summary: 's',
      }),
    ).not.toThrow();
    expect(() =>
      Risks.parse({
        risks: [{ kind: 'security', title: 't', explanation: 'e', severity: 'high', file_refs: [] }],
      }),
    ).not.toThrow();
    expect(() =>
      PrHistory.parse({
        history: [
          {
            pr_number: 401,
            title: 't',
            merged_at: '2026-03-18',
            author: 'a',
            files_overlap: [],
            notes: 'n',
          },
        ],
      }),
    ).not.toThrow();
  });

  it('BlastRadiusResponse / PrHistoryResponse', () => {
    const blast = {
      changed_symbols: [{ name: 'rateLimit', file: 'a.ts', kind: 'function' }],
      downstream: [
        {
          symbol: 'rateLimit',
          callers: [{ name: 'publicRouter', file: 'b.ts', line: 23 }],
          endpoints_affected: ['GET /x'],
          crons_affected: [],
          rank: 0.4,
          truncated: false,
        },
      ],
      summary: 's',
      degraded: true,
      reason: 'index_partial',
      indexed_sha: null,
      limits: { max_callers_per_symbol: 20, bfs_depth: 2 },
    };
    expect(() => BlastRadiusResponse.parse(blast)).not.toThrow();
    expect(() => BlastRadiusResponse.parse({ ...blast, reason: 'bogus' })).toThrow();
    expect(() => PrHistoryResponse.parse({ history: [], unavailable_reason: null })).not.toThrow();
    expect(() =>
      PrHistoryResponse.parse({ history: [], unavailable_reason: 'github_error' }),
    ).not.toThrow();
  });

  it('SmartDiff (data.jsx DIFF)', () => {
    const d = SmartDiff.parse({
      groups: [
        {
          role: 'core',
          files: [{ path: 'a.ts', additions: 84, deletions: 0, finding_lines: [28, 52] }],
        },
      ],
      split_suggestion: { too_big: false, total_lines: 285, proposed_splits: [] },
    });
    expect(d.groups[0]!.role).toBe('core');
  });

  it('SmartDiff accepts all five roles and rejects unknown ones', () => {
    const build = (role: string) => ({
      groups: [{ role, files: [] }],
      split_suggestion: { too_big: false, total_lines: 0, proposed_splits: [] },
    });
    for (const role of ['core', 'tests', 'wiring', 'docs', 'boilerplate']) {
      expect(SmartDiff.parse(build(role)).groups[0]!.role).toBe(role);
    }
    expect(() => SmartDiff.parse(build('misc'))).toThrow();
  });

  it('Conformance / Onboarding / EvalRun / MemoryItem', () => {
    expect(() =>
      Conformance.parse({
        spec_id: 's1',
        spec_title: 'Spec',
        items: [{ requirement: 'r', status: 'implemented' }],
        completeness_pct: 80,
      }),
    ).not.toThrow();
    expect(() =>
      Onboarding.parse({
        sections: [{ kind: 'architecture', title: 'T', body: 'b', links: [] }],
      }),
    ).not.toThrow();
    expect(() =>
      EvalRun.parse({
        recall: 0.82,
        precision: 0.91,
        citation_accuracy: 0.95,
        traces_passed: 17,
        traces_total: 20,
        duration_ms: 12000,
        cost_usd: 0.23,
        per_trace: [{ name: 't01', pass: true, expected: 'x', actual: 'x' }],
      }),
    ).not.toThrow();
    expect(() =>
      MemoryItem.parse({
        content: 'c',
        scope: 'team',
        kind: 'decision',
        confidence: 0.92,
        sources: [{ pr: 401, context: 'ctx' }],
      }),
    ).not.toThrow();
  });

  it('RunTrace (data2.jsx TRACE single-document)', () => {
    const trace = RunTrace.parse({
      config: { agent: 'Security Reviewer', version: 'v7', model: 'gpt-4.1', pr: 482, source: 'local' },
      stats: { duration_ms: 8200, tokens_in: 14820, tokens_out: 1240, findings: 3, grounding: '3/3 passed' },
      prompt_assembly: { system: 's', user: 'u' },
      tool_calls: [{ tool: 'read_file', args: "'src/config.ts'", meta: '1,240 bytes', ms: 120 }],
      raw_output: '{}',
      memory_pulled: [{ pr: 288, text: 'verified via stripe-signature' }],
      specs_read: ['specs/security-baseline.md'],
      log: [{ t: '00.00', kind: 'info', msg: 'started' }],
    });
    expect(trace.tool_calls).toHaveLength(1);
    // Pre-M1 traces have no cost_usd — still valid (UI shows "—").
    expect(trace.stats.cost_usd).toBeUndefined();
  });

  it('RunStats.cost_usd (M1 run cost badge): number or null', () => {
    const stats = { duration_ms: 1, tokens_in: 1, tokens_out: 1, findings: 0, grounding: '0/0 passed' };
    expect(RunStats.parse({ ...stats, cost_usd: 0.0013 }).cost_usd).toBe(0.0013);
    expect(RunStats.parse({ ...stats, cost_usd: null }).cost_usd).toBeNull();
    expect(() => RunStats.parse({ ...stats, cost_usd: '0.01' })).toThrow();
  });
});

describe('platform DTOs', () => {
  it('Settings defaults + passthrough', () => {
    const s = Settings.parse({ extra_key: 'x' });
    expect(s.theme).toBe('dark');
    expect((s as Record<string, unknown>).extra_key).toBe('x');
  });

  it('Repo + PrDetail', () => {
    expect(() =>
      Repo.parse({
        id: 'r1',
        workspace_id: 'w1',
        owner: 'acme',
        name: 'payments-api',
        full_name: 'acme/payments-api',
        default_branch: 'main',
        clone_path: null,
        last_polled_at: null,
        created_by: null,
      }),
    ).not.toThrow();
    expect(() =>
      PrDetail.parse({
        number: 482,
        title: 't',
        author: 'a',
        branch: 'b',
        base: 'main',
        head_sha: 'sha',
        additions: 1,
        deletions: 0,
        files_count: 1,
        status: 'open',
        files: [],
        commits: [],
      }),
    ).not.toThrow();
  });
  it('PrMeta.latest_findings (M1 findings preview): briefs, null or absent', () => {
    const pr = {
      number: 482,
      title: 't',
      author: 'a',
      branch: 'b',
      base: 'main',
      head_sha: 'sha',
      additions: 1,
      deletions: 0,
      files_count: 1,
      status: 'open',
    };
    const brief = {
      id: 'f1',
      severity: 'CRITICAL',
      category: 'security',
      title: 'Hardcoded secret',
      file: 'src/config.ts',
      start_line: 12,
      end_line: 12,
      confidence: 0.98,
      rationale: 'A live key is committed.',
    };
    expect(PrMeta.parse({ ...pr, latest_findings: [brief] }).latest_findings).toEqual([brief]);
    expect(PrMeta.parse({ ...pr, latest_findings: null }).latest_findings).toBeNull();
    expect(PrMeta.parse(pr).latest_findings).toBeUndefined();
    expect(() =>
      PrMeta.parse({ ...pr, latest_findings: [{ ...brief, severity: 'INFO' }] }),
    ).toThrow();
  });
});

/** M3 Step 1 — intent-layer contracts (specs/M3-intent-layer.md, "Contracts"). */
describe('M3 intent-layer contracts', () => {
  const finding = {
    id: 'f1',
    severity: 'CRITICAL',
    category: 'security',
    title: 't',
    file: 'a.ts',
    start_line: 1,
    end_line: 1,
    rationale: 'r',
    confidence: 0.9,
  };
  const source = { id: 's1', kind: 'issue', ref: 'acme/api#3', status: 'used', chars: 120 };
  const record = {
    intent: 'Add rate-limit overrides',
    in_scope: ['overrides'],
    out_of_scope: ['auth'],
    pr_id: 'pr-1',
    confidence: 'high',
    sources: [source],
    missing_context: [{ ref: 'https://example.com/doc', reason: 'requires auth' }],
    notes: 'plan wins over description',
    head_sha: 'abc1234',
    provider: 'openrouter',
    model: 'deepseek/deepseek-v4-flash',
    tokens_in: 1000,
    tokens_out: 100,
    cost_usd: 0.001,
    derived_at: '2026-11-29T10:00:00.000Z',
  };

  it('Finding.scope is nullish: absent parses, "in"/"out" are kept, other values rejected', () => {
    expect(Finding.parse(finding).scope).toBeUndefined();
    expect(Finding.parse({ ...finding, scope: 'out' }).scope).toBe('out');
    expect(Finding.parse({ ...finding, scope: 'in' }).scope).toBe('in');
    expect(Finding.parse({ ...finding, scope: null }).scope).toBeNull();
    expect(() => Finding.parse({ ...finding, scope: 'maybe' })).toThrow();
  });

  it('IntentSource: round-trips; rejects an unknown status or kind', () => {
    expect(IntentSource.parse({ ...source, title: 'T', reason: 'limit: max 3 issues' })).toMatchObject(source);
    for (const kind of ['title', 'description', 'files', 'issue', 'pull', 'repo_doc', 'changed_doc', 'github_doc', 'gist', 'web_doc']) {
      expect(() => IntentSource.parse({ ...source, kind })).not.toThrow();
    }
    expect(() => IntentSource.parse({ ...source, status: 'read' })).toThrow();
    expect(() => IntentSource.parse({ ...source, kind: 'pdf' })).toThrow();
  });

  it('MissingContext requires ref and reason', () => {
    expect(MissingContext.parse({ ref: 'x', reason: 'not found at PR head' })).toEqual({
      ref: 'x',
      reason: 'not found at PR head',
    });
    expect(() => MissingContext.parse({ ref: 'x' })).toThrow();
  });

  it('IntentClassification: confidence and notes optional; confidence limited to high|medium|low', () => {
    const base = { intent: 'i', in_scope: ['a'], out_of_scope: [], sources_used: ['s1'] };
    expect(IntentClassification.parse(base).sources_used).toEqual(['s1']);
    expect(IntentClassification.parse({ ...base, confidence: 'low', notes: 'n' }).confidence).toBe('low');
    expect(() => IntentClassification.parse({ ...base, confidence: 'certain' })).toThrow();
  });

  it('PrIntentRecord round-trips; cost_usd nullable; keeps field name `intent`', () => {
    expect(PrIntentRecord.parse(record)).toEqual(record);
    expect(PrIntentRecord.parse({ ...record, cost_usd: null }).cost_usd).toBeNull();
    expect(() => PrIntentRecord.parse({ ...record, confidence: 'certain' })).toThrow();
    const { sources: _s, ...noSources } = record;
    expect(() => PrIntentRecord.parse(noSources)).toThrow();
  });

  it('PrIntentResponse: every status; intent null while deriving; unknown status rejected', () => {
    for (const status of ['none', 'deriving']) {
      expect(() => PrIntentResponse.parse({ status, intent: null })).not.toThrow();
    }
    for (const status of ['ready', 'stale']) {
      expect(PrIntentResponse.parse({ status, intent: record }).intent).toEqual(record);
    }
    expect(PrIntentResponse.parse({ status: 'failed', intent: null, reason: 'provider_error' })).toEqual({
      status: 'failed',
      intent: null,
      reason: 'provider_error',
    });
    expect(() => PrIntentResponse.parse({ status: 'pending', intent: null })).toThrow();
  });

  it('PrIntentResponse: failed needs a known reason code (no free-text error)', () => {
    for (const reason of ['no_provider_key', 'provider_error', 'timeout', 'invalid_output', 'github_unavailable', 'internal']) {
      expect(PrIntentResponse.parse({ status: 'failed', intent: null, reason })).toMatchObject({ reason });
    }
    expect(() => PrIntentResponse.parse({ status: 'failed', intent: null })).toThrow();
    expect(() => PrIntentResponse.parse({ status: 'failed', intent: null, error: 'boom' })).toThrow();
    expect(() => PrIntentResponse.parse({ status: 'failed', intent: null, reason: 'upstream 503' })).toThrow();
  });

  it('PrIntentResponse: ready/stale require a record; none/deriving/failed forbid one', () => {
    expect(() => PrIntentResponse.parse({ status: 'ready', intent: null })).toThrow();
    expect(() => PrIntentResponse.parse({ status: 'stale', intent: null })).toThrow();
    for (const status of ['none', 'deriving', 'failed']) {
      expect(() => PrIntentResponse.parse({ status, intent: record })).toThrow();
    }
  });

  it('rejects negative counts and non-positive issue numbers', () => {
    expect(() => IntentSource.parse({ ...source, chars: -1 })).toThrow();
    expect(IntentSource.parse({ ...source, chars: 0 }).chars).toBe(0);
    expect(() => PrIntentRecord.parse({ ...record, tokens_in: -1 })).toThrow();
    expect(() => PrIntentRecord.parse({ ...record, tokens_out: -1 })).toThrow();
    const stats = { duration_ms: 1, tokens_in: 1, tokens_out: 1, findings: 0, grounding: '0/0 passed' };
    expect(() => RunStats.parse({ ...stats, scope_filtered: -1 })).toThrow();
    expect(RunStats.parse({ ...stats, scope_filtered: 0 }).scope_filtered).toBe(0);
    const summary = {
      run_id: 'r1', agent_id: null, agent_name: null, provider: null, model: null, status: 'done',
      error: null, duration_ms: 1, tokens_in: 1, tokens_out: 1, cost_usd: null, findings_count: 0,
      grounding: null, ran_at: null, score: null, blockers: null,
    };
    expect(RunSummary.parse({ ...summary, scope_filtered: 0 }).scope_filtered).toBe(0);
    expect(() => RunSummary.parse({ ...summary, scope_filtered: -1 })).toThrow();
    expect(LinkedRef.parse({ owner: 'acme', repo: 'api', number: 1 }).number).toBe(1);
    expect(() => LinkedRef.parse({ owner: 'acme', repo: 'api', number: 0 })).toThrow();
    expect(() => LinkedRef.parse({ owner: 'acme', repo: 'api', number: -1 })).toThrow();
  });

  it('LinkedRef + PrDetail.linked_refs (nullish) and RunStats.scope_filtered', () => {
    expect(LinkedRef.parse({ owner: 'acme', repo: 'api', number: 3 })).toEqual({ owner: 'acme', repo: 'api', number: 3 });
    expect(() => LinkedRef.parse({ owner: 'acme', repo: 'api', number: '3' })).toThrow();
    const pr = {
      number: 1, title: 't', author: 'a', branch: 'b', base: 'main', head_sha: 's',
      additions: 0, deletions: 0, files_count: 0, status: 'open', files: [], commits: [],
    };
    expect(PrDetail.parse(pr).linked_refs).toBeUndefined();
    expect(PrDetail.parse({ ...pr, linked_refs: [{ owner: 'acme', repo: 'api', number: 3 }] }).linked_refs).toHaveLength(1);
    const stats = { duration_ms: 1, tokens_in: 1, tokens_out: 1, findings: 0, grounding: '0/0 passed' };
    expect(RunStats.parse({ ...stats, scope_filtered: 2 }).scope_filtered).toBe(2);
  });
});

describe('Project context contracts (SPEC-01)', () => {
  const baseTrace = {
    config: { agent: 'a', model: 'm' },
    stats: { duration_ms: 1, tokens_in: 1, tokens_out: 1, findings: 0, grounding: 'ok' },
    prompt_assembly: { system: 's', user: 'u' },
    tool_calls: [],
    raw_output: '',
    memory_pulled: [],
    specs_read: [],
    log: [],
  };

  it('ProjectContextListing parses a capped listing', () => {
    const parsed = ProjectContextListing.parse({
      roots: ['**/{specs,docs,insights}/**/*.md'],
      scanned_at: '2026-12-09T10:00:00.000Z',
      cloning: false,
      files_total: 2,
      tokens_total: 10,
      truncated: true,
      documents: [
        { path: 'specs/a.md', type: 'specs', tokens: 10, size_bytes: 40, used_by_agents: 1 },
        { path: 'docs/b.md', type: 'docs', tokens: null, size_bytes: 0, used_by_agents: 0 },
      ],
    });
    expect(parsed.truncated).toBe(true);
    expect(parsed.documents[1]?.tokens).toBeNull();
  });

  it('RunTrace without specs_detail/specs_skipped still parses (AC-58)', () => {
    expect(RunTrace.safeParse(baseTrace).success).toBe(true);
    const withNew = RunTrace.safeParse({
      ...baseTrace,
      prompt_assembly: {
        system: 's',
        user: 'u',
        specs_detail: [{ path: 'docs/a.md', tokens: 3, from: 'skill', skill_name: 'sk' }],
      },
      specs_skipped: [{ path: 'docs/x.md', reason: 'missing' }],
    });
    expect(withNew.success).toBe(true);
  });

  it('specs_detail rejects a non-int tokens', () => {
    const r = RunTrace.safeParse({
      ...baseTrace,
      prompt_assembly: {
        system: 's',
        user: 'u',
        specs_detail: [{ path: 'docs/a.md', tokens: 1.5, from: 'agent' }],
      },
    });
    expect(r.success).toBe(false);
  });
});
