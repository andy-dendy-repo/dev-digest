import { rmSync } from 'node:fs';
import { OpenRouterProvider } from '@devdigest/reviewer-core';
import { resolveConfig, resolveResultPath } from './config.js';
import type { CiEnv } from './context.js';
import { redact, toLogLine } from './redact.js';
import { runCi, type RunCiDeps } from './run.js';

/**
 * The CLI without the process: env in, exit code out. Reads CI env vars
 * directly. This is intended, not a `SecretsProvider` bypass: the runner works
 * outside the server's DI graph, in the target repo's own CI (see `AGENTS.md`).
 *
 * Every failure ends here as one redacted log line and exit code 1.
 */
export async function main(
  env: CiEnv = process.env,
  overrides: Pick<Partial<RunCiDeps>, 'llm' | 'fetchImpl'> = {},
): Promise<number> {
  try {
    // The PR branch may contain a `devdigest-result.json`, and a reused
    // workspace may hold an old one. The workflow uploads this file even when
    // the run fails, so remove it before anything can fail.
    const resultPath = resolveResultPath(env);
    // `recursive` (the PR may commit a directory there) only for our own default
    // path: a wrong DEVDIGEST_RESULT_PATH must not delete a whole directory.
    rmSync(resultPath, { force: true, recursive: !env.DEVDIGEST_RESULT_PATH });

    const { devdigestDir, postAs, apiKey } = resolveConfig(env);
    const result = await runCi({
      devdigestDir,
      env,
      postAs,
      resultPath,
      llm: overrides.llm ?? new OpenRouterProvider(apiKey),
      ...(overrides.fetchImpl ? { fetchImpl: overrides.fetchImpl } : {}),
    });
    if (result.artifact === null) return fail(result.error, env);

    for (const { finding: f, reason } of result.dropped) {
      const text = `dropped ${f.severity} ${f.file}:${f.start_line} "${f.title}": ${reason}`;
      console.log(`[agent-runner] ${toLogLine(redact(text, env)).slice(0, 500)}`);
    }
    const { skipped, oldSide, noText } = result.coverage;
    console.log(
      `[agent-runner] findings=${result.artifact.findings_count} blockers=${result.blockers} ` +
        `gateTriggered=${result.gateTriggered} posted=${result.posted.kind} ` +
        `dropped=${result.dropped.length} skipped=${skipped.length} oldSide=${oldSide.length} noText=${noText.length}`,
    );
    return result.exitCode;
  } catch (err) {
    return fail(err instanceof Error ? err.message : String(err), env);
  }
}

function fail(message: string, env: CiEnv): number {
  console.error(`[agent-runner] FAILED: ${toLogLine(redact(message, env))}`);
  return 1;
}
