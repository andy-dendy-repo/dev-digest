import { describe, expect, it } from 'vitest';
import { TOOLS } from '../src/tools/registry.js';

describe('tool registry', () => {
  it('lists the five tools in the workflow order the spec fixes', () => {
    expect(TOOLS.map((t) => t.name)).toEqual([
      'list_agents',
      'run_agent_on_pr',
      'get_findings',
      'get_conventions',
      'get_blast_radius',
    ]);
  });

  it('gives every tool a title, a description and annotations', () => {
    for (const tool of TOOLS) {
      expect(tool.config.title, tool.name).toBeTruthy();
      expect(tool.config.description.length, tool.name).toBeGreaterThan(80);
      expect(tool.config.annotations, tool.name).toBeDefined();
      expect(tool.config.inputSchema, tool.name).toBeDefined();
    }
  });

  it('states destructiveHint explicitly everywhere, because the protocol defaults it to true', () => {
    for (const tool of TOOLS) {
      expect(tool.config.annotations.destructiveHint, tool.name).toBe(false);
    }
  });

  it('gives only run_agent_on_pr a write annotation', () => {
    const writers = TOOLS.filter((t) => t.config.annotations.readOnlyHint !== true);
    expect(writers.map((t) => t.name)).toEqual(['run_agent_on_pr']);
  });

  it('puts verbosity on get_findings alone', () => {
    for (const tool of TOOLS) {
      const accepts = tool.config.inputSchema.safeParse({
        run_id: 'r',
        repo: 'acme/payments-api',
        pr: 482,
        agent: 'Security Reviewer',
        verbosity: 'detailed',
      });
      const shape = accepts.success ? JSON.stringify(accepts.data) : '';
      expect(shape.includes('"verbosity"'), tool.name).toBe(tool.name === 'get_findings');
    }
  });
});
