/**
 * M3 Step 18 — LLM adapter failures (plain Errors from reviewer-core) map to the
 * 502 `external_service_error` envelope with a generic message. The model's raw
 * output is logged (capped at 2000 chars) and never reaches the response body.
 */
import { describe, it, expect } from 'vitest';
import { StructuredOutputError, LlmTimeoutError } from '@devdigest/reviewer-core';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/platform/config.js';

const config = loadConfig({ ...process.env, NODE_ENV: 'test' } as NodeJS.ProcessEnv);

const RAW_SENTINEL = 'RAW_SENTINEL_sk-live-secret';

async function appThrowing(err: Error) {
  const app = await buildApp({ config });
  app.get('/__llm', async () => {
    throw err;
  });
  return app;
}

describe('LLM error mapping', () => {
  it('maps StructuredOutputError to a generic 502 and never sends `raw`', async () => {
    const app = await appThrowing(
      new StructuredOutputError('model output invalid at /srv/secret/path', { raw: RAW_SENTINEL }),
    );
    const res = await app.inject({ method: 'GET', url: '/__llm' });
    expect(res.statusCode).toBe(502);
    const body = res.json();
    expect(body.error.code).toBe('external_service_error');
    expect(body.error.message).toBe('The LLM provider returned an unusable response');
    expect(res.body).not.toContain(RAW_SENTINEL);
    expect(res.body).not.toContain('/srv/secret/path');
    await app.close();
  });

  it('maps LlmTimeoutError to a generic 502', async () => {
    const app = await appThrowing(new LlmTimeoutError('request aborted after 120000ms to api.openai.com'));
    const res = await app.inject({ method: 'GET', url: '/__llm' });
    expect(res.statusCode).toBe(502);
    expect(res.json().error).toEqual({
      code: 'external_service_error',
      message: 'The LLM provider did not respond in time',
    });
    expect(res.body).not.toContain('api.openai.com');
    await app.close();
  });

  it('logs raw capped at 2000 chars', async () => {
    const app = await appThrowing(
      new StructuredOutputError('bad', { raw: `${RAW_SENTINEL}${'x'.repeat(5000)}` }),
    );
    const logged: unknown[] = [];
    const spy = (arg: unknown) => {
      logged.push(arg);
    };
    const orig = app.log.error.bind(app.log);
    // Capture what the handler passes to the logger without changing behaviour.
    (app.log as { error: unknown }).error = (...args: unknown[]) => {
      spy(args[0]);
      return (orig as (...a: unknown[]) => void)(...args);
    };
    const res = await app.inject({ method: 'GET', url: '/__llm' });
    expect(res.statusCode).toBe(502);
    expect(res.body).not.toContain(RAW_SENTINEL);
    const entry = logged.find((l) => l && typeof l === 'object' && 'raw' in (l as object)) as { raw: string } | undefined;
    expect(entry, 'raw was logged').toBeDefined();
    expect(entry!.raw.startsWith(RAW_SENTINEL)).toBe(true);
    expect(entry!.raw).toHaveLength(2000);
    await app.close();
  });
});
