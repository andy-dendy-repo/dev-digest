/**
 * intent ports — what reference resolution needs from the outside world, as the
 * narrow slices of the shared adapter ports it actually calls.
 *
 *   github     → `OctokitGitHubClient` (`adapters/github`)
 *   git        → `SimpleGitClient`     (`adapters/git`)
 *   docFetcher → `NodeDocFetcher`      (`adapters/doc-fetcher`, SSRF-safe)
 */
import type { DocFetcher, GitClient, GitHubClient } from '@devdigest/shared';

export interface ResolverDeps {
  github: Pick<GitHubClient, 'getIssue' | 'getContent' | 'getGist'>;
  git: Pick<GitClient, 'fetchPullHead' | 'readFileAt'>;
  docFetcher: DocFetcher;
}
