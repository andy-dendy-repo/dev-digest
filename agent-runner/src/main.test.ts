import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { LLMProvider, Review } from '@devdigest/shared';
import { main } from './main.js';
import type { FetchLike } from './github.js';

/** Tests for the CLI layer: configuration, logging and the result file. No network, no real LLM. */

const API_KEY = 'sk-or-v1-SENTINELKEY0123456789';
const GH_TOKEN = 'ghs_SENTINELTOKEN0123456789';

const DIFF = `diff --git a/a.ts b/a.ts
--- a/a.ts
+++ b/a.ts
@@ -1,1 +1,2 @@
 ok
+bad
`;

const REVIEW: Review = {
  verdict: 'approve',
  summary: 's',
  score: 1,
  findings: [
    { id: 'f', severity: 'CRITICAL', category: 'bug', title: 't', file: 'a.ts', start_line: 2, end_line: 2, rationale: 'r', confidence: 1, kind: 'finding' },
  ],
};

function stubLlm(result: Review | Error): LLMProvider {
  return {
    id: 'openrouter',
    listModels: async () => [],
    complete: async () => { throw new Error('unused'); },
    embed: async () => [],
    completeStructured: async () => {
      if (result instanceof Error) throw result;
      return { data: result as never, model: 'm', tokensIn: 1, tokensOut: 1, costUsd: 0, raw: '', attempts: 1 };
    },
  };
}

describe('main', () => {
  let dir: string;
  let env: Record<string, string | undefined>;
  let logged: string[];
  let posted: string[];
  let fetchImpl: FetchLike;

  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), 'devdigest-runner-main-'));
    mkdirSync(path.join(dir, 'agents'));
    writeFileSync(path.join(dir, 'agents', 'a.yaml'), 'name: "A"\nmodel: "v/m"\nsystem_prompt: "p"\n');
    env = {
      OPENROUTER_API_KEY: API_KEY,
      GITHUB_TOKEN: GH_TOKEN,
      GITHUB_REPOSITORY: 'acme/widgets',
      PR_NUMBER: '7',
      DEVDIGEST_DIR: dir,
      DEVDIGEST_RESULT_PATH: path.join(dir, 'result.json'),
    };
    logged = [];
    posted = [];
    fetchImpl = (async (_url: unknown, init?: RequestInit) => {
      if (init?.method === 'POST') posted.push(String(init.body));
      return new Response(init?.method === 'POST' ? '{}' : DIFF, { status: 200 });
    }) as FetchLike;
    for (const m of ['log', 'error', 'warn'] as const) {
      vi.spyOn(console, m).mockImplementation((...args: unknown[]) => void logged.push(args.map(String).join(' ')));
    }
  });

  afterEach(() => {
    vi.restoreAllMocks();
    rmSync(dir, { recursive: true, force: true });
  });

  const output = () => logged.join('\n');

  it('names every missing variable and exits 1 when nothing is configured', async () => {
    const code = await main({ DEVDIGEST_RESULT_PATH: path.join(dir, 'result.json') });
    expect(code).toBe(1);
    expect(output()).toMatch(/configuration/i);
    for (const name of ['OPENROUTER_API_KEY', 'GITHUB_TOKEN', 'GITHUB_REPOSITORY', 'PR_NUMBER']) {
      expect(output()).toContain(name);
    }
  });

  it.each(['None', 'comment'])('rejects DEVDIGEST_POST_AS=%s instead of posting a review', async (value) => {
    const code = await main({ ...env, DEVDIGEST_POST_AS: value }, { llm: stubLlm(REVIEW), fetchImpl });
    expect(code).toBe(1);
    expect(output()).toContain('DEVDIGEST_POST_AS');
    expect(posted).toEqual([]);
  });

  it('post_as=none works without a token and sends no Authorization header', async () => {
    const headers: unknown[] = [];
    const code = await main(
      { ...env, DEVDIGEST_POST_AS: 'none', GITHUB_TOKEN: undefined },
      {
        llm: stubLlm({ ...REVIEW, findings: [] }),
        fetchImpl: (async (_u: unknown, init?: RequestInit) => {
          headers.push(init?.headers);
          return new Response(DIFF);
        }) as FetchLike,
      },
    );
    expect(code).toBe(0);
    expect(headers).toHaveLength(1);
    expect(headers[0]).not.toHaveProperty('Authorization');
  });

  it('removes a result file that was already there when the run fails', async () => {
    const resultPath = env.DEVDIGEST_RESULT_PATH!;
    writeFileSync(resultPath, '{"findings_count":0,"cost_usd":0,"agent":"forged"}');
    writeFileSync(path.join(dir, 'agents', 'a.yaml'), 'name: ""\n');
    expect(await main(env, { llm: stubLlm(REVIEW), fetchImpl })).toBe(1);
    expect(existsSync(resultPath)).toBe(false);

    writeFileSync(resultPath, '{"forged":true}');
    expect(await main({ DEVDIGEST_RESULT_PATH: resultPath })).toBe(1);
    expect(existsSync(resultPath)).toBe(false);
  });

  it('logs a failure on one line, so repo content cannot start a workflow command', async () => {
    writeFileSync(path.join(dir, 'agents', 'a.yaml'), 'name: A\n::error::pwned\n');
    expect(await main(env, { llm: stubLlm(REVIEW), fetchImpl })).toBe(1);
    expect(output()).toContain('pwned');
    expect(output().split(/[\r\n]/).some((l) => l.trimStart().startsWith('::'))).toBe(false);
  });

  it('never prints a runner command, whatever the repo content is', async () => {
    const warn = vi.spyOn(process, 'emitWarning').mockImplementation(() => undefined);
    // An unresolved tag makes the yaml package print a warning on a run that passes.
    writeFileSync(path.join(dir, 'agents', 'a.yaml'), 'name: "A"\nmodel: "v/m"\nsystem_prompt: !x "p"\n');
    await main(env, { llm: stubLlm({ ...REVIEW, findings: [] }), fetchImpl });
    expect(warn).not.toHaveBeenCalled();

    await main(env, { llm: stubLlm(new Error('boom ##[error]pwned')), fetchImpl });
    expect(output()).toContain('pwned');
    expect(output()).not.toContain('##[');
  });

  it('logs findings that grounding dropped', async () => {
    const finding = { ...REVIEW.findings[0]!, start_line: 999, end_line: 999, title: 'lost one' };
    expect(await main(env, { llm: stubLlm({ ...REVIEW, findings: [finding] }), fetchImpl })).toBe(0);
    expect(output()).toMatch(/dropped.*CRITICAL.*a\.ts:999.*lost one/);
  });

  describe('secrets stay out of logs, the result file and posted bodies', () => {
    const expectNoSecrets = () => {
      const file = existsSync(env.DEVDIGEST_RESULT_PATH!) ? readFileSync(env.DEVDIGEST_RESULT_PATH!, 'utf8') : '';
      for (const text of [output(), file, posted.join('\n')]) {
        expect(text).not.toContain('SENTINEL');
      }
    };

    it('on a completed review', async () => {
      expect(await main(env, { llm: stubLlm(REVIEW), fetchImpl })).toBe(1);
      expect(posted).toHaveLength(1);
      expect(existsSync(env.DEVDIGEST_RESULT_PATH!)).toBe(true);
      expectNoSecrets();
    });

    it('when the model repeats a secret in a finding', async () => {
      const finding = { ...REVIEW.findings[0]!, title: API_KEY, rationale: GH_TOKEN, suggestion: API_KEY };
      const lost = { ...finding, start_line: 999, end_line: 999 };
      expect(await main(env, { llm: stubLlm({ ...REVIEW, findings: [finding, lost] }), fetchImpl })).toBe(1);
      expect(posted[0]).toContain('***');
      expectNoSecrets();
    });

    it('when the LLM error echoes the key', async () => {
      const llm = stubLlm(new Error(`401 invalid key ${API_KEY}`));
      expect(await main(env, { llm, fetchImpl })).toBe(1);
      expect(output()).toContain('401 invalid key');
      expectNoSecrets();
    });

    it('when the GitHub error body echoes the token', async () => {
      const failing = (async () => new Response(`bad token ${GH_TOKEN}`, { status: 401 })) as FetchLike;
      expect(await main(env, { llm: stubLlm(REVIEW), fetchImpl: failing })).toBe(1);
      expect(output()).toContain('401');
      expectNoSecrets();
    });

    it('when a malformed token makes the real fetch throw with the header value', async () => {
      env.GITHUB_TOKEN = 'ghs_SENTINELfirst\nSENTINELsecond';
      // Header validation throws before any connection is opened.
      const realFetch = ((u: string, i?: RequestInit) => {
        new Headers(i?.headers);
        throw new Error(`unreachable: ${u}`);
      }) as unknown as FetchLike;
      expect(await main(env, { llm: stubLlm(REVIEW), fetchImpl: realFetch })).toBe(1);
      expect(output()).toContain('invalid header value');
      expectNoSecrets();
    });
  });
});
