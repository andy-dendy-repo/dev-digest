import { describe, expect, it } from 'vitest';
import { getBlastRadius } from '../src/tools/get-blast-radius.js';
import { TOOLS } from '../src/tools/registry.js';
import type { ToolDeps } from '../src/tools/tool.js';

/**
 * The deliberate stub. These tests protect the two things that make it a
 * usable exercise rather than a hole: the contract is real and visible, and
 * calling it says exactly where to write the code.
 */

// The handler must not touch any of this — a dep that throws proves it.
const forbidden = new Proxy({} as ToolDeps, {
  get() {
    throw new Error('get_blast_radius must not call the API while it is a stub');
  },
});

describe('get_blast_radius', () => {
  it('fails honestly instead of returning an empty impact map', async () => {
    const res = await getBlastRadius.run({ repo: 'acme/payments-api', pr: 482 }, forbidden);
    expect(res.isError).toBe(true);
    expect(res.structuredContent).toBeUndefined();
  });

  it('points at the file and the route the exercise needs', async () => {
    const res = await getBlastRadius.run({ repo: 'acme/payments-api', pr: 482 }, forbidden);
    const text = res.content[0]!.text;
    expect(text).toContain('mcp/src/tools/get-blast-radius.ts');
    expect(text).toContain('specs/M4-devdigest-mcp.md');
    expect(text).toContain('get_findings');
  });

  it('leads with NOT IMPLEMENTED, so a model reads it in tools/list and skips the call', () => {
    expect(getBlastRadius.config.description.startsWith('NOT IMPLEMENTED')).toBe(true);
    expect(getBlastRadius.config.title).toContain('not implemented');
  });

  it('keeps a real input schema, so the exercise is the handler and not the contract', () => {
    expect(getBlastRadius.config.inputSchema.safeParse({ repo: 'acme/payments-api', pr: 482 }).success).toBe(true);
    expect(getBlastRadius.config.inputSchema.safeParse({ repo: 'acme', pr: 482 }).success).toBe(false);
    expect(getBlastRadius.config.inputSchema.safeParse({ repo: 'acme/payments-api', pr: 0 }).success).toBe(false);
  });

  it('stays registered rather than hidden behind a flag', () => {
    expect(TOOLS.map((t) => t.name)).toContain('get_blast_radius');
  });
});
