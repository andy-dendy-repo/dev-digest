/**
 * M2 — demo conventions for the seeded repo (acme/payments-api), so the
 * Conventions page (and e2e flow 10) has data without a model call. One is
 * accepted, two are pending. Seeded only while the repo has no conventions,
 * so a re-seed never overwrites a user's decisions.
 */
export interface SeedConvention {
  rule: string;
  evidencePath: string;
  evidenceSnippet: string;
  evidenceStartLine: number;
  evidenceEndLine: number;
  confidence: number;
  status: 'pending' | 'accepted' | 'rejected';
}

export const SEED_CONVENTIONS: SeedConvention[] = [
  {
    rule: 'Always use async/await instead of .then() chains',
    evidencePath: 'src/api/users.ts',
    evidenceSnippet: 'const user = await db.users.find(id);\nconst posts = await db.posts.findMany({ userId });',
    evidenceStartLine: 23,
    evidenceEndLine: 31,
    confidence: 0.91,
    status: 'accepted',
  },
  {
    rule: 'All public route handlers return typed Result<T, ApiError>',
    evidencePath: 'src/api/public/index.ts',
    evidenceSnippet: 'function handler(): Result<Item[], ApiError> {\n  return ok(items);\n}',
    evidenceStartLine: 14,
    evidenceEndLine: 20,
    confidence: 0.78,
    status: 'pending',
  },
  {
    rule: 'Redis access goes through src/lib/redis.ts singleton',
    evidencePath: 'src/lib/redis.ts',
    evidenceSnippet: 'export const redis = new Redis(config.redisUrl);',
    evidenceStartLine: 1,
    evidenceEndLine: 9,
    confidence: 0.85,
    status: 'pending',
  },
];
