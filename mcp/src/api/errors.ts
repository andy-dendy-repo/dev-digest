/**
 * Errors this package raises, each carrying text meant for an agent to act on.
 *
 * Anthropic's tool guidance is explicit that error strings are prompt surface:
 * "specific and actionable improvements, rather than opaque error codes". So
 * none of these ever surfaces a bare status code — every message says what to
 * do next.
 */

/** Base class: anything with a `.message` already fit to show an agent. */
export class McpToolError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    // Without this every subclass reports `name === 'Error'`, which makes a
    // stack or a log line say nothing about which failure it was.
    this.name = new.target.name;
  }
}

/** The API is not answering at all — almost always "the dev stack is not running". */
export class ApiUnreachableError extends McpToolError {
  constructor(apiUrl: string, cause?: unknown) {
    super(
      `The DevDigest API is not reachable at ${apiUrl}. Start it with \`./scripts/dev.sh\` from the ` +
        'repo root (or set DEVDIGEST_API_URL if it runs elsewhere), then try again.',
      { cause },
    );
  }
}

/** The API answered, but not with success. */
export class ApiStatusError extends McpToolError {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/**
 * The API answered with a shape this build does not understand. Called out
 * separately because it means the MCP schemas and the server contracts have
 * drifted — a different problem from the request being wrong.
 */
export class ApiContractError extends McpToolError {
  constructor(endpoint: string, detail: string) {
    super(
      `The DevDigest API returned a response this MCP build does not understand (${endpoint}): ${detail}. ` +
        'The API and the MCP response schemas are probably out of sync — tell the user to check the ' +
        'DevDigest version.',
    );
  }
}

/** Turn a non-2xx response into a message that names the fix. */
export function statusMessage(status: number, endpoint: string, serverMessage?: string | null): string {
  const tail = serverMessage ? ` (${serverMessage})` : '';
  switch (status) {
    case 404:
      return `DevDigest has no such record${tail}. Check the repository name, pull request number or run id you passed.`;
    case 422:
      return `DevDigest rejected those arguments${tail}. A repository is "owner/name" and a pull request is its GitHub number, not a uuid.`;
    case 429:
      return (
        'DevDigest is rate-limiting this client (120 requests/minute, and review runs 10/minute)' +
        `${tail}. Wait a few seconds before trying again; avoid repeating the call in a loop.`
      );
    case 500:
    case 502:
    case 503:
      return `The DevDigest API failed to handle the request${tail}. Check the API logs — this is a server-side problem, not a bad argument.`;
    default:
      return `The DevDigest API answered ${status} for ${endpoint}${tail}.`;
  }
}
