import * as z from 'zod/v4';
import { capText, limit, truncationNotice, withUntrustedNotice } from '../format.js';
import { guard, RepoArg, toolOk, type ToolDefinition } from './tool.js';

const Input = z.object({
  repo: RepoArg,
  status: z
    .enum(['accepted', 'pending', 'rejected', 'all'])
    .default('accepted')
    .describe('Which candidates to return. Accepted rules are the ones reviewers actually enforce.'),
  limit: z.number().int().min(1).max(200).default(50),
});

/**
 * Read-only by construction: `GET /repos/:id/conventions` is a plain DB read.
 * The billed extractor (`POST .../conventions/extract`, 5 requests/minute) is
 * deliberately not exposed — an agent should never be able to spend money
 * re-scanning a repository as a side effect of asking what the rules are.
 *
 * `evidence_snippet` (up to 30 lines of code per rule) is dropped: it is what
 * makes the API response 18-30 KB, and to write code the agent needs the rule,
 * not the proof. `learned_from` still points at the file for a human.
 */
export const getConventions: ToolDefinition<typeof Input> = guard({
  name: 'get_conventions',
  config: {
    title: "Read a repository's coding conventions",
    description:
      'Read the coding conventions DevDigest extracted from a repository — the house rules its ' +
      'reviewers enforce, each with the file it was learned from. Read these before writing or ' +
      'reviewing code in that repository so your changes match the existing style instead of ' +
      'generic defaults. Returns stored conventions only: it does not re-scan the repository, ' +
      'makes no model call and costs nothing. Returns accepted rules by default.',
    inputSchema: Input,
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  run: async (args, { client, resolver, maxChars }) => {
    const repoId = await resolver.repoId(args.repo);
    const view = await client.conventions(repoId);

    const matching =
      args.status === 'all'
        ? view.candidates
        : view.candidates.filter((c) => c.status === args.status);

    const page = limit(matching, args.limit);
    const conventions = page.items.map((c) => ({
      rule: c.rule,
      learned_from: c.evidence_path,
      // Echoed because it stops meaning "accepted" the moment status is 'all'.
      status: c.status,
      confidence: c.confidence,
    }));

    const data = {
      repo: args.repo,
      last_scan_at: view.last_scan_at ?? null,
      count: conventions.length,
      truncated: page.truncated,
      conventions,
    };

    if (conventions.length === 0) {
      const text =
        view.candidates.length === 0
          ? `No conventions have been extracted for ${args.repo} yet. Extract them in the DevDigest UI (Repo → Conventions), then call this again.`
          : `${args.repo} has ${view.candidates.length} convention candidate(s), but none with status "${args.status}". Call again with status: "all" to see them.`;
      return toolOk(data, text);
    }

    const nextStep = 'Raise `limit` to see the rest.';
    const body = JSON.stringify(data, null, 2);
    const text = page.truncated
      ? `${body}\n\n${truncationNotice(conventions.length, page.total, nextStep)}`
      : body;

    // Rules are model-written from a repository's own code, so they carry the
    // same risk as findings: the agent reads them, so they are labelled.
    return toolOk(data, capText(withUntrustedNotice(text), maxChars, nextStep));
  },
});
