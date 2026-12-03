import type { SmartDiff } from '@devdigest/shared';
import { NotFoundError } from '../../platform/errors.js';
import { buildSmartDiff, latestFindingsPerAgent } from './helpers.js';
import type { SmartDiffServiceDeps } from './ports.js';

/** Smart diff of a stored PR: no GitHub call, no LLM call. */
export class SmartDiffService {
  constructor(private readonly deps: SmartDiffServiceDeps) {}

  async forPull(workspaceId: string, prId: string): Promise<SmartDiff> {
    const found = await this.deps.pulls.findPull(workspaceId, prId);
    if (!found) throw new NotFoundError('Pull request not found');
    const [detail, reviews] = await Promise.all([
      this.deps.pulls.storedDetail(prId),
      this.deps.reviews.reviewsForPull(prId),
    ]);
    return buildSmartDiff(detail.files, latestFindingsPerAgent(reviews));
  }
}
