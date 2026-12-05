/**
 * Review module constants.
 */

/**
 * Studio review strategy. 'single-pass' = send the WHOLE diff in ONE LLM call.
 * We deliberately do NOT use 'auto'/map-reduce by default: map-reduce makes one
 * call PER FILE, which is slow and fragile (any single file's transient 5xx
 * fails the entire run) and unnecessary — the whole diff already fits the
 * model's context.
 */
export const REVIEW_STRATEGY = 'single-pass' as const;

/**
 * Run error when the loaded diff has no changed files with a text patch. The
 * executor fails the run instead of calling the model, which would otherwise
 * approve an empty diff with a perfect score.
 */
export const EMPTY_DIFF_ERROR =
  'PR diff is empty: no changed files with a text patch were found, so there is nothing to review. ' +
  'Open the PR in DevDigest to refresh it from GitHub, then run the review again.';
