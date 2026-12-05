/**
 * `GET /repos/:id/pulls` query (`modules/pulls/domain.ts`): defaults keep the
 * old unfiltered behaviour, and out-of-range paging is rejected at the edge.
 */
import { describe, it, expect } from 'vitest';
import { ListPullsQuery, MAX_PER_PAGE } from '../src/modules/pulls/domain.js';

describe('ListPullsQuery', () => {
  it('defaults to the first page of 50, all statuses', () => {
    expect(ListPullsQuery.parse({})).toEqual({ page: 1, per_page: 50 });
  });

  it('coerces query-string numbers and accepts a review status', () => {
    expect(ListPullsQuery.parse({ status: 'stale', page: '3', per_page: '20' })).toEqual({
      status: 'stale',
      page: 3,
      per_page: 20,
    });
  });

  it('rejects page 0, an oversized page and an unknown status', () => {
    expect(ListPullsQuery.safeParse({ page: '0' }).success).toBe(false);
    expect(ListPullsQuery.safeParse({ per_page: String(MAX_PER_PAGE + 1) }).success).toBe(false);
    expect(ListPullsQuery.safeParse({ status: 'approved' }).success).toBe(false);
  });
});
