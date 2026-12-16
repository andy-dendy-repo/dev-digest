/**
 * M3 Step 1 guard: the review request sent when NO intent is present must stay
 * byte-identical. Snapshots were generated on the unchanged code, before any M3 edit.
 * (a) the JSON schema of the request schema used by reviewPullRequest,
 * (b) assemblePrompt output with every optional part set.
 */
import { describe, it, expect } from 'vitest';
import { toJsonSchema } from '../src/llm/structured.js';
import { REVIEW_REQUEST_SCHEMA } from '../src/review/run.js';
import { assemblePrompt } from '../src/prompt.js';

describe('review request without intent (byte-identical guard)', () => {
  it('JSON schema of the Review request schema is unchanged', async () => {
    const { schema, name } = toJsonSchema(REVIEW_REQUEST_SCHEMA, 'Review');
    expect(name).toBe('Review');
    await expect(JSON.stringify(schema, null, 2) + '\n').toMatchFileSnapshot(
      './__snapshots__/review-request-schema.json',
    );
  });

  it('assemblePrompt output with every optional part is unchanged', async () => {
    const out = assemblePrompt({
      system: 'AGENT-SYSTEM-PROMPT',
      skills: ['### skill-a\n> do a\n\nbody a', '### skill-b\n> do b\n\nbody b'],
      memory: ['memory one', 'memory two'],
      specs: [
        { path: 'docs/one.md', text: 'spec chunk one' },
        { path: 'docs/two.md', text: 'spec chunk two' },
      ],
      callers: 'callerFn() calls changedFn()',
      repoMap: 'src/a.ts: export function changedFn(): void',
      prDescription: 'This PR fixes the thing.',
      task: 'Review PR #482 "Fix the thing"',
      diff: 'diff --git a/src/a.ts b/src/a.ts\n@@ -1,1 +1,1 @@\n-old\n+new\n',
    });
    await expect(JSON.stringify(out, null, 2) + '\n').toMatchFileSnapshot(
      './__snapshots__/assemble-prompt-all-parts.json',
    );
  });
});
