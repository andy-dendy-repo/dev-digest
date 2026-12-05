import { z } from 'zod';
import { PrStatus } from '@devdigest/shared';

/** Largest page the PR list serves in one request. */
export const MAX_PER_PAGE = 100;

/**
 * Query of `GET /repos/:id/pulls`. Every field is optional, so a client that
 * sends none keeps today's behaviour (first 50 PRs, all statuses).
 *   status   — keep only PRs with this (derived) review status
 *   page     — 1-based page number
 *   per_page — page size, 1..MAX_PER_PAGE
 */
export const ListPullsQuery = z.object({
  status: PrStatus.optional(),
  page: z.coerce.number().int().positive().max(10_000).default(1),
  per_page: z.coerce.number().int().positive().max(MAX_PER_PAGE).default(50),
});
export type ListPullsQuery = z.infer<typeof ListPullsQuery>;
