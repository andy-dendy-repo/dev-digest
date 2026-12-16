import { describe, it, expect } from 'vitest';
import { PrBriefRecord } from '@devdigest/shared';
import { seedBriefRecord, BRIEF_CALLER_REF, BRIEF_FOCUS_FILE, BRIEF_FOCUS_LINE } from '../src/db/seed-brief.js';
import { PR_482_HEAD_SHA } from '../src/db/seed-intent.js';

/** #482's seeded changed files (server/src/db/seed.ts); a brief link outside this set is "not in the diff". */
const PR_482_FILES = ['src/middleware/ratelimit.ts', 'src/api/public/webhooks.ts', 'src/config.ts', 'src/api/users.ts'];
const refPath = (ref: string) => ref.replace(/:\d+$/, '');

/** The seeded PR #482 brief without a DB: a valid stored record the UI and e2e flow 14 can rely on. */
describe('seedBriefRecord', () => {
  const record = seedBriefRecord({ headSha: PR_482_HEAD_SHA });

  it('is a valid PrBriefRecord for #482\'s head SHA with no blast data', () => {
    expect(PrBriefRecord.safeParse(record).success).toBe(true);
    expect(record.head_sha).toBe(PR_482_HEAD_SHA);
    expect(record.blast).toBeNull();
    expect(record.inputs).toContainEqual({ input: 'blast_radius', status: 'missing', reason: 'no_data', tokens: 0 });
  });

  it('has 3 risks and 2-4 focus items, every focus file one of #482\'s seeded files', () => {
    expect(record.risks.risks).toHaveLength(3);
    expect(record.review_focus.length).toBeGreaterThanOrEqual(2);
    expect(record.review_focus.length).toBeLessThanOrEqual(4);
    for (const f of record.review_focus) expect(PR_482_FILES, f.file).toContain(f.file);
    expect(record.review_focus[0]).toMatchObject({ file: BRIEF_FOCUS_FILE, line: BRIEF_FOCUS_LINE });
  });

  it('has exactly one risk ref outside the diff (a caller), and every other ref is a changed file', () => {
    const refs = record.risks.risks.flatMap((r) => r.file_refs);
    const outside = refs.filter((r) => !PR_482_FILES.includes(refPath(r)));
    expect(outside).toEqual([BRIEF_CALLER_REF]);
  });
});
