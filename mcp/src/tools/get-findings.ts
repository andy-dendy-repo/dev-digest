import * as z from 'zod/v4';
import { McpToolError } from '../api/errors.js';
import { isTerminal, type ApiReview, type ApiRunSummary } from '../contracts.js';
import {
  bySeverity,
  capText,
  limit,
  SEVERITIES,
  shapeFinding,
  truncationNotice,
  withUntrustedNotice,
  type Severity,
  type Verbosity,
} from '../format.js';
import { guard, PrArg, RepoArg, toolOk, type ToolDeps, type ToolDefinition, type ToolResult } from './tool.js';

const Input = z
  .object({
    run_id: z
      .string()
      .optional()
      .describe('Run id returned by run_agent_on_pr. Takes precedence over repo/pr.'),
    repo: RepoArg.optional(),
    pr: PrArg.optional(),
    agent: z
      .string()
      .optional()
      .describe("With repo/pr: this agent's latest run instead of the newest run overall."),
    severity: z.array(z.enum(SEVERITIES)).optional(),
    limit: z.number().int().min(1).max(100).default(20),
    verbosity: z
      .enum(['concise', 'detailed'])
      .default('concise')
      .describe('detailed keeps the full rationale and adds finding ids and confidence.'),
  })
  .refine((v) => v.run_id !== undefined || (v.repo !== undefined && v.pr !== undefined), {
    message: 'Pass run_id, or both repo and pr.',
    path: ['run_id'],
  });

/**
 * The only tool with a `verbosity` switch: it is the one whose job is sometimes
 * to hand over everything. Elsewhere a second mode would be a knob with no
 * reader — `run_agent_on_pr` returns concise findings and an agent that wants
 * the detail comes here with the run_id.
 */
export const getFindings: ToolDefinition<typeof Input> = guard({
  name: 'get_findings',
  config: {
    title: 'Read findings from a finished review',
    description:
      'Read the verdict and findings of a review that has already run. No new review is started ' +
      'and nothing is billed. Pass the run_id returned by run_agent_on_pr, or a repository and ' +
      'pull request number to get the most recent run for that pull request. Use this after ' +
      'run_agent_on_pr timed out, to re-read an earlier review, or to answer a question about ' +
      'findings the user mentions. Returns the 20 most severe findings by default — raise limit ' +
      'or filter by severity when you need more.',
    inputSchema: Input,
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  run: async (args, deps) => {
    // The `.refine()` above guarantees this, but only at runtime — the inferred
    // type still has both halves optional. Narrow here so the helper needs no
    // assertions, and so relaxing the refinement becomes a compile error rather
    // than a request to `/repos/undefined/pulls/undefined`.
    let runId = args.run_id;
    if (runId === undefined) {
      if (args.repo === undefined || args.pr === undefined) {
        throw new McpToolError('Pass run_id, or both repo and pr.');
      }
      runId = await latestRunId({ repo: args.repo, pr: args.pr, agent: args.agent }, deps);
    }

    const review = await deps.client.reviewForRun(runId);
    return renderFindings({
      review,
      runId,
      verbosity: args.verbosity,
      max: args.limit,
      severity: args.severity,
      maxChars: deps.maxChars,
    });
  },
});

/** repo + pr (+ optional agent) → the newest matching run that actually finished. */
async function latestRunId(
  args: { repo: string; pr: number; agent?: string | undefined },
  { client, resolver }: ToolDeps,
): Promise<string> {
  const { prId } = await resolver.pull(args.repo, args.pr);
  const runs = await client.runsForPull(prId);

  const agent = args.agent?.trim().toLowerCase();
  const wanted = agent ? runs.filter((r) => r.agent_name?.trim().toLowerCase() === agent) : runs;

  if (wanted.length === 0) {
    throw new McpToolError(
      args.agent
        ? `No run by "${args.agent}" on ${args.repo}#${args.pr}. Call list_agents for the configured names, or run_agent_on_pr to start one.`
        : `${args.repo}#${args.pr} has not been reviewed yet. Call run_agent_on_pr to review it.`,
    );
  }

  // `/pulls/:id/runs` is newest-first; take the newest that produced something.
  const done = wanted.find((r) => r.status === 'done');
  if (!done) return describeUnfinished(wanted, args);
  return done.run_id;
}

function describeUnfinished(runs: ApiRunSummary[], args: { repo: string; pr: number }): never {
  const newest = runs[0]!;
  if (!isTerminal(newest.status)) {
    throw new McpToolError(
      `The review of ${args.repo}#${args.pr} is still running (run_id ${newest.run_id}). ` +
        'Call this tool again with that run_id in a minute.',
    );
  }
  throw new McpToolError(
    `The last review of ${args.repo}#${args.pr} ended as "${newest.status}"${
      newest.error ? `: ${newest.error}` : ''
    }. No findings were produced. Call run_agent_on_pr to try again.`,
  );
}

/** Shared by get_findings and run_agent_on_pr so one review renders one way. */
export function renderFindings(o: {
  review: ApiReview;
  runId: string;
  verbosity: Verbosity;
  max: number;
  severity?: readonly Severity[] | undefined;
  /** Upper bound on the rendered text; see `format.capText`. */
  maxChars: number;
  extra?: Record<string, unknown>;
}): ToolResult {
  const severity = o.severity?.length ? new Set<string>(o.severity) : null;
  const wanted = severity
    ? o.review.findings.filter((f) => severity.has(f.severity))
    : o.review.findings;

  // Dismissed findings are noise unless the caller asked for everything.
  const visible =
    o.verbosity === 'detailed' ? wanted : wanted.filter((f) => f.dismissed_at == null);

  const sorted = [...visible].sort(bySeverity);
  const page = limit(sorted, o.max);

  const data = {
    run_id: o.runId,
    agent: o.review.agent_name ?? null,
    verdict: o.review.verdict ?? null,
    summary: o.review.summary ?? null,
    score: o.review.score ?? null,
    findings_count: sorted.length,
    truncated: page.truncated,
    findings: page.items.map((f) => shapeFinding(f, o.verbosity)),
    ...(o.extra ?? {}),
  };

  const nextStep = 'Raise `limit`, or filter with `severity: ["CRITICAL"]` to see the worst first.';
  const body = JSON.stringify(data, null, 2);
  const text = page.truncated
    ? `${body}\n\n${truncationNotice(page.items.length, page.total, nextStep)}`
    : body;

  // The notice first, then the cap: a result cut at maxChars must still carry
  // the warning, because the text it cuts into is the untrusted part.
  return toolOk(data, capText(withUntrustedNotice(text), o.maxChars, nextStep));
}
