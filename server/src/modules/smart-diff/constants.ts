import type { SmartDiffRole } from '@devdigest/shared';

/** Display order of the role groups on the Files changed tab. */
export const SMART_DIFF_ROLE_ORDER = [
  'core',
  'tests',
  'wiring',
  'docs',
  'boilerplate',
] as const satisfies readonly SmartDiffRole[];

// Compile-time exhaustiveness: a role added to the contract but missing above would make
// `buildSmartDiff` silently drop its files, so fail the build instead.
type MissingRoles = Exclude<SmartDiffRole, (typeof SMART_DIFF_ROLE_ORDER)[number]>;
const _everyRoleHasAnOrder: [MissingRoles] extends [never] ? true : never = true;
void _everyRoleHasAnOrder;

/** One classification rule: files matching any glob get `role`. */
export interface ClassifyRule {
  role: SmartDiffRole;
  globs: readonly string[];
}

/**
 * Classification rules in MATCH order (first match wins); `core` is the fallback. This order
 * differs from the display order: a snapshot under `__tests__/` is boilerplate, `.claude/**` markdown
 * is wiring, `e2e/README.md` is tests.
 *
 * Glob semantics: a pattern without `/` matches the basename at any depth; a pattern with `/` is
 * anchored at the repo root; `**` matches zero or more segments, `*` stays inside one segment.
 */
export const CLASSIFY_RULES: readonly ClassifyRule[] = [
  {
    role: 'boilerplate',
    globs: [
      '*.lock',
      'pnpm-lock.yaml',
      'package-lock.json',
      'yarn.lock',
      '**/dist/**',
      '**/build/**',
      '**/__snapshots__/**',
      '*.snap',
      '*.generated.*',
      '*.min.js',
    ],
  },
  {
    role: 'tests',
    globs: [
      '**/*.test.ts',
      '**/*.test.tsx',
      '**/*.it.test.ts',
      '**/*.spec.ts',
      '**/test/**',
      '**/tests/**',
      '**/__tests__/**',
      'e2e/**',
    ],
  },
  {
    role: 'wiring',
    globs: [
      'index.ts',
      'index.js',
      '*.config.*',
      'tsconfig*.json',
      '.eslintrc*',
      '.env*',
      'docker-compose*.yml',
      '.github/**',
      '.claude/**',
    ],
  },
  {
    role: 'docs',
    globs: ['**/*.md', 'docs/**', 'README*', 'CHANGELOG*', 'LICENSE'],
  },
];
