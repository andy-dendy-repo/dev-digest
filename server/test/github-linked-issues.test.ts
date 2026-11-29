import { describe, it, expect } from 'vitest';
import { closingIssueNumbers } from '../src/adapters/github/linked-issues.js';

/**
 * M3 Step 4 — the PR-body linked-issue parse is narrowed to closing keywords +
 * (#N | owner/repo#N | issue URL). A bare `#12` or "see #12" is NOT a link.
 */
const REPO = { owner: 'acme', name: 'api' };

describe('closingIssueNumbers', () => {
  it.each([
    ['closes #12', 'closes #12'],
    ['Closes #12 (capitalised)', 'Closes #12'],
    ['fixes #12', 'fixes #12'],
    ['fixed #12', 'fixed #12'],
    ['resolves #12', 'resolves #12'],
    ['resolved #12', 'resolved #12'],
    ['closing keyword mid-text', 'Adds limits.\n\nCloses #12\n'],
    ['colon form', 'Fixes: #12'],
  ])('matches %s', (_label, body) => {
    expect(closingIssueNumbers(body, REPO)).toEqual([12]);
  });

  it.each([
    ['see #12', 'see #12'],
    ['bare #12', '#12'],
    ['mention in a sentence', 'Follow-up to #12, not related to the fix'],
    ['no reference at all', 'just a description'],
    ['empty body', ''],
  ])('does NOT match %s', (_label, body) => {
    expect(closingIssueNumbers(body, REPO)).toEqual([]);
  });

  it('matches owner/repo#N for this repo', () => {
    expect(closingIssueNumbers('Fixes acme/api#3', REPO)).toEqual([3]);
  });

  it('matches a full issue URL for this repo', () => {
    expect(closingIssueNumbers('Closes https://github.com/acme/api/issues/7', REPO)).toEqual([7]);
  });

  it('collects several closing refs once each', () => {
    expect(closingIssueNumbers('Closes #1, fixes #2 and resolves #1', REPO).sort()).toEqual([1, 2]);
  });
});
