import type { PullsPort } from '../pulls/ports.js';
import type { ReviewsPort } from '../reviews/ports.js';

/** Smart diff reads through narrow slices of the pulls and reviews ports; it owns no tables. */
export interface SmartDiffServiceDeps {
  pulls: Pick<PullsPort, 'findPull' | 'storedDetail'>;
  reviews: Pick<ReviewsPort, 'reviewsForPull'>;
}
