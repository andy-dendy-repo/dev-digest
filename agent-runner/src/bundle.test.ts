import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { execFile } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { CiResultArtifact } from '@devdigest/shared';

/**
 * Runs the real ncc bundle the way a target repo does: `index.js` copied alone
 * to another directory, in its own process. GitHub and OpenRouter are redirected
 * to a local stub server by a preload script; any other host throws.
 */

const run = promisify(execFile);
const pkg = path.resolve(__dirname, '..');

const PRELOAD = `
import http from 'node:http';
import https from 'node:https';
const port = Number(process.env.STUB_PORT);
const allow = (host) => { if (!['api.github.com', 'openrouter.ai'].includes(host)) throw new Error('blocked host ' + host); };
const realFetch = globalThis.fetch;
globalThis.fetch = (url, init) => {
  const u = new URL(url); allow(u.hostname);
  return realFetch('http://127.0.0.1:' + port + u.pathname, init);
};
// The OpenAI SDK uses node-fetch, which goes through https.request.
https.request = (o, cb) => {
  allow(o.hostname);
  return http.request({ method: o.method, headers: o.headers, path: o.path, hostname: '127.0.0.1', port }, cb);
};
`;

const CHANGED = `diff --git a/a.ts b/a.ts
--- a/a.ts
+++ b/a.ts
@@ -1,1 +1,2 @@
 ok
+bad
`;

const DELETED = `diff --git a/a.ts b/a.ts
deleted file mode 100644
--- a/a.ts
+++ /dev/null
@@ -1,2 +0,0 @@
-ok
-bad
`;

const finding = (severity: string) => ({
  id: 'f', severity, category: 'security', title: 'T', file: 'a.ts', start_line: 2, end_line: 2,
  rationale: 'r', suggestion: null, confidence: 1, kind: 'finding',
});

interface Outcome { code: number; output: string }

describe('dist/index.js on its own', () => {
  let root: string;
  let appDir: string;
  let entry: string;
  let server: Server;
  let findings: unknown[];
  let diff: string;
  let reviews: string[];

  beforeAll(async () => {
    root = mkdtempSync(path.join(tmpdir(), 'devdigest-bundle-'));
    const out = path.join(root, 'out');
    await run(process.execPath, [
      path.join(pkg, 'node_modules/@vercel/ncc/dist/ncc/cli.js'), 'build', 'src/index.ts', '-o', out, '--no-cache',
    ], { cwd: pkg });
    appDir = path.join(root, 'with space');
    mkdirSync(appDir);
    entry = path.join(appDir, 'index.js');
    copyFileSync(path.join(out, 'index.js'), entry);
    writeFileSync(path.join(root, 'preload.mjs'), PRELOAD);

    server = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        if (req.url?.endsWith('/chat/completions')) {
          // The model always claims "approve", so the gate can't be following it.
          const content = JSON.stringify({ verdict: 'approve', summary: 's', score: 99, findings });
          res.setHeader('content-type', 'application/json');
          res.end(JSON.stringify({ choices: [{ message: { content } }], usage: { prompt_tokens: 1, completion_tokens: 1, cost: 0.01 } }));
        } else if (req.method === 'POST') {
          reviews.push(Buffer.concat(chunks).toString());
          res.end('{}');
        } else {
          res.end(diff);
        }
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  }, 120_000);

  afterAll(() => {
    server?.close();
    rmSync(root, { recursive: true, force: true });
  });

  beforeEach(() => {
    findings = [];
    reviews = [];
    diff = CHANGED;
    for (const f of readdirSync(appDir)) if (f !== 'index.js') rmSync(path.join(appDir, f), { recursive: true });
  });

  async function exec(args: string[], env: Record<string, string> = {}): Promise<Outcome> {
    try {
      const { stdout, stderr } = await run(process.execPath, args, { cwd: appDir, env });
      return { code: 0, output: stdout + stderr };
    } catch (err) {
      const e = err as { code: number; stdout: string; stderr: string };
      return { code: e.code, output: e.stdout + e.stderr };
    }
  }

  it('exits 1 with a configuration error when no env vars are set', async () => {
    const link = path.join(root, 'link');
    symlinkSync(appDir, link);
    for (const file of ['index.js', entry, path.join(link, 'index.js')]) {
      const { code, output } = await exec([file]);
      expect(code).toBe(1);
      expect(output).toContain('[agent-runner] FAILED: Invalid configuration');
      expect(output).toContain('OPENROUTER_API_KEY');
      expect(output).not.toMatch(/ERR_MODULE_NOT_FOUND|Cannot find/);
    }
  }, 30_000);

  async function review(): Promise<Outcome> {
    mkdirSync(path.join(appDir, '.devdigest/agents'), { recursive: true });
    writeFileSync(path.join(appDir, '.devdigest/agents/a.yaml'), 'name: "A"\nmodel: "v/m"\nsystem_prompt: "p"\nci_fail_on: critical\n');
    return exec(['--import', pathToFileURL(path.join(root, 'preload.mjs')).href, 'index.js'], {
      OPENROUTER_API_KEY: 'sk-or-SENTINEL', GITHUB_TOKEN: 'ghs_SENTINEL', GITHUB_REPOSITORY: 'acme/widgets', PR_NUMBER: '7',
      STUB_PORT: String((server.address() as AddressInfo).port),
    });
  }

  it.each([
    ['a grounded CRITICAL finding', CHANGED, [finding('CRITICAL')], 1, 'REQUEST_CHANGES'],
    ['no findings', CHANGED, [], 0, 'COMMENT'],
    ['a CRITICAL finding on a deleted file', DELETED, [finding('CRITICAL')], 1, 'REQUEST_CHANGES'],
  ])('full run with %s', async (_name, prDiff, modelFindings, exit, event) => {
    diff = prDiff;
    findings = modelFindings;
    const { code, output } = await review();
    expect(output).toContain(`findings=${modelFindings.length}`);
    expect(code).toBe(exit);
    expect(reviews).toHaveLength(1);
    expect(JSON.parse(reviews[0]!).event).toBe(event);

    const resultPath = path.join(appDir, 'devdigest-result.json');
    expect(existsSync(resultPath)).toBe(true);
    const artifact = readFileSync(resultPath, 'utf8');
    expect(CiResultArtifact.safeParse(JSON.parse(artifact)).success).toBe(true);
    for (const text of [output, artifact, reviews[0]!]) expect(text).not.toContain('SENTINEL');
  }, 30_000);
});
