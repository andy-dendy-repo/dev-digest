import { describe, it, expect } from 'vitest';
import type { SmartDiffRole } from '@devdigest/shared';
import { classifyFile } from '../src/modules/smart-diff/classify.js';
import { SMART_DIFF_ROLE_ORDER } from '../src/modules/smart-diff/constants.js';

/**
 * Pure classifier table (specs/M3-smart-diff.md, Scope 1). First match wins in the order
 * boilerplate → tests → wiring → docs → core. `dist/` and `build/` match at any depth;
 * `docs/**` and `e2e/**` are anchored at the repo root.
 */

const TABLE: [path: string, role: SmartDiffRole][] = [
  // boilerplate
  ['yarn.lock', 'boilerplate'],
  ['Cargo.lock', 'boilerplate'],
  ['client/yarn.lock', 'boilerplate'],
  ['pnpm-lock.yaml', 'boilerplate'],
  ['server/pnpm-lock.yaml', 'boilerplate'],
  ['package-lock.json', 'boilerplate'],
  ['e2e/package-lock.json', 'boilerplate'],
  ['dist/app.js', 'boilerplate'],
  ['server/dist/app.js', 'boilerplate'],
  ['build/out.js', 'boilerplate'],
  ['client/build/static/x.js', 'boilerplate'],
  ['src/__snapshots__/a.txt', 'boilerplate'],
  ['src/ui/button.snap', 'boilerplate'],
  ['src/api.generated.ts', 'boilerplate'],
  ['public/vendor.min.js', 'boilerplate'],
  // tests
  ['src/a.test.ts', 'tests'],
  ['client/src/Button.test.tsx', 'tests'],
  ['server/test/x.it.test.ts', 'tests'],
  ['src/a.spec.ts', 'tests'],
  ['test/helpers/app.ts', 'tests'],
  ['server/test/helpers/pg.ts', 'tests'],
  ['tests/fixtures/data.ts', 'tests'],
  ['src/__tests__/a.ts', 'tests'],
  ['e2e/specs/01-x.flow.json', 'tests'],
  // wiring
  ['index.ts', 'wiring'],
  ['src/webhooks/index.ts', 'wiring'],
  ['src/index.js', 'wiring'],
  ['vitest.config.ts', 'wiring'],
  ['client/vitest.config.ts', 'wiring'],
  ['tsconfig.json', 'wiring'],
  ['server/tsconfig.build.json', 'wiring'],
  ['.eslintrc.json', 'wiring'],
  ['.env', 'wiring'],
  ['server/.env.local', 'wiring'],
  ['docker-compose.yml', 'wiring'],
  ['docker-compose.dev.yml', 'wiring'],
  ['.github/workflows/ci.yml', 'wiring'],
  ['.claude/settings.json', 'wiring'],
  // docs
  ['README.md', 'docs'],
  ['README', 'docs'],
  ['docs/guide.png', 'docs'],
  ['docs/adr/0001.md', 'docs'],
  ['src/notes.md', 'docs'],
  ['packages/a/README.md', 'docs'],
  ['CHANGELOG.md', 'docs'],
  ['CHANGELOG', 'docs'],
  ['LICENSE', 'docs'],
  // core (fallback)
  ['src/config.ts', 'core'],
  ['src/app.ts', 'core'],
  ['package.json', 'core'],
  ['server/src/modules/pulls/service.ts', 'core'],
  // pinned ambiguous / depth cases
  ['src/__tests__/__snapshots__/x.snap', 'boilerplate'],
  ['.claude/skills/security/SKILL.md', 'wiring'],
  ['e2e/README.md', 'tests'],
  ['server/docs/x.ts', 'core'],
];

describe('classifyFile', () => {
  it.each(TABLE)('%s → %s', (path, role) => {
    expect(classifyFile(path)).toBe(role);
  });

  it('classifies a 10 000-char path in under 50 ms (no ReDoS)', () => {
    const deep = `${'a/'.repeat(5000)}x.ts`;
    const flat = `${'a'.repeat(10_000)}.zzz`;
    for (const p of [deep, flat]) {
      const start = performance.now();
      classifyFile(p);
      expect(performance.now() - start).toBeLessThan(50);
    }
  });
});

describe('SMART_DIFF_ROLE_ORDER', () => {
  it('is the display order', () => {
    expect([...SMART_DIFF_ROLE_ORDER]).toEqual(['core', 'tests', 'wiring', 'docs', 'boilerplate']);
  });
});
