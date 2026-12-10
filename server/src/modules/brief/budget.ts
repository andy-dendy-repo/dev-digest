import { buildBriefPrompt, type BriefPromptInput } from '@devdigest/reviewer-core';
import type { BriefInputName, ChatMessage } from '@devdigest/shared';
import { BRIEF_TOKEN_BUDGET, TRUNCATED_MARK, type BriefFacts } from './domain.js';

export interface BudgetStatus {
  input: BriefInputName;
  status: 'used' | 'truncated' | 'empty';
  tokens: number;
}

export type BudgetResult =
  | {
      ok: true;
      messages: ChatMessage[];
      sections: { id: string; text: string }[];
      statuses: BudgetStatus[];
      totalTokens: number;
    }
  | { ok: false; reason: 'input_too_large' };

/** What has been cut so far. Everything else is the never-cut residue. */
interface Cuts {
  /** Documents still sent; `keep` is the number of characters of the text kept (all when null). */
  docs: { path: string; text: string; keep: number | null }[];
  docsCut: boolean;
  issueKeep: number | null;
  /** Number of caller groups still sent. */
  callerGroups: number;
  descriptionKeep: number | null;
  filesKept: number;
}

const cutText = (text: string, keep: number | null): string => {
  if (keep === null || keep >= text.length) return text;
  let head = text.slice(0, keep);
  const last = head.charCodeAt(head.length - 1);
  if (last >= 0xd800 && last <= 0xdbff) head = head.slice(0, -1);
  return `${head.trimEnd()}\n${TRUNCATED_MARK}`;
};

function renderIntent(facts: BriefFacts): string {
  const intent = facts.intent;
  if (!intent) return '';
  const list = (items: string[]) => (items.length > 0 ? items.map((i) => `- ${i}`).join('\n') : '- (none)');
  return `Intent: ${intent.intent}\nIn scope:\n${list(intent.in_scope)}\nOut of scope:\n${list(intent.out_of_scope)}`;
}

function renderBlast(facts: BriefFacts, groups: number): string {
  const blast = facts.blast;
  if (!blast) return '';
  const parts: string[] = [];
  if (blast.summary.trim().length > 0) parts.push(blast.summary);
  if (blast.changed_symbols.length > 0) {
    parts.push(`Changed symbols:\n${blast.changed_symbols.map((s) => `- ${s.name} (${s.kind}) — ${s.file}`).join('\n')}`);
  }
  const kept = blast.downstream.slice(0, groups).filter((g) => g.callers.length > 0);
  if (kept.length > 0) {
    parts.push(
      `Callers:\n${kept
        .map((g) => `${g.symbol}:\n${g.callers.map((c) => `- ${c.name} — ${c.file}:${c.line}`).join('\n')}`)
        .join('\n')}`,
    );
  }
  if (blast.downstream.slice(groups).some((g) => g.callers.length > 0)) parts.push(TRUNCATED_MARK);
  return parts.join('\n');
}

function renderFiles(facts: BriefFacts, kept: number): string {
  if (facts.files.length === 0) return '';
  const lines = facts.files.slice(0, kept).map((f) => `${f.path} +${f.additions} −${f.deletions} ${f.role}`);
  const rest = facts.files.length - Math.min(kept, facts.files.length);
  if (rest > 0) lines.push(`+${rest} more files`);
  const add = facts.files.reduce((n, f) => n + f.additions, 0);
  const del = facts.files.reduce((n, f) => n + f.deletions, 0);
  lines.push(`Totals: ${facts.files.length} files, +${add} −${del}`);
  return lines.join('\n');
}

function renderInput(facts: BriefFacts, cuts: Cuts, unavailable: BriefPromptInput['unavailable']): BriefPromptInput {
  const issue = facts.linkedIssue;
  const issueBody = issue ? cutText(issue.body, cuts.issueKeep) : '';
  return {
    title: facts.title,
    description: cutText(facts.description, cuts.descriptionKeep),
    linkedIssue: issue ? (issueBody.trim().length > 0 ? `${issue.title}\n\n${issueBody}` : issue.title) : '',
    intent: renderIntent(facts),
    blastRadius: renderBlast(facts, cuts.callerGroups),
    diffStats: renderFiles(facts, cuts.filesKept),
    docs: cuts.docs.map((d) => ({ path: d.path, text: cutText(d.text, d.keep) })),
    unavailable,
  };
}

/** Largest `n` in [lo, hi] for which `fits(n)` holds (assumed monotone); -1 when none does. */
function largestFit(lo: number, hi: number, fits: (n: number) => boolean): number {
  if (!fits(lo)) return -1;
  let good = lo;
  let high = hi;
  let low = lo;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (fits(mid)) {
      good = mid;
      low = mid;
    } else {
      high = mid - 1;
    }
  }
  return good;
}

/**
 * Renders the prompt and cuts it to `budget` tokens in the AC-39 order:
 * documents (last whole doc first, then the first doc from its end) → issue body → callers
 * (lowest-ranked group first) → description → files (from the end of Smart Diff order).
 * A cut of the issue body, the callers or the description is applied only when it can make the
 * input fit; otherwise it is skipped and the later steps do the work. The title, issue title,
 * intent, blast summary, changed symbols, totals and rules are never cut: when they alone exceed
 * the budget the result is `input_too_large`. Pure; `countTokens` is injected.
 */
export function fitToBudget(
  facts: BriefFacts,
  countTokens: (text: string) => number,
  budget: number = BRIEF_TOKEN_BUDGET,
  unavailable: BriefPromptInput['unavailable'] = [],
): BudgetResult {
  const cuts: Cuts = {
    docs: facts.docs.map((d) => ({ path: d.path, text: d.text, keep: null })),
    docsCut: false,
    issueKeep: null,
    callerGroups: facts.blast?.downstream.length ?? 0,
    descriptionKeep: null,
    filesKept: facts.files.length,
  };
  const total = (c: Cuts): number =>
    buildBriefPrompt(renderInput(facts, c, unavailable)).messages.reduce((n, m) => n + countTokens(m.content), 0);
  const fits = (c: Cuts): boolean => total(c) <= budget;
  const with_ = (patch: Partial<Cuts>): Cuts => ({ ...cuts, ...patch });

  let blastCut = false;
  let issueCut = false;
  let descriptionCut = false;
  let filesCut = false;

  // 1. Documents: unconditional, last whole document first, then the first one from its end.
  while (!fits(cuts) && cuts.docs.length > 0) {
    cuts.docsCut = true;
    if (cuts.docs.length > 1) {
      cuts.docs = cuts.docs.slice(0, -1);
      continue;
    }
    const doc = cuts.docs[0]!;
    const keep = largestFit(0, doc.text.length, (k) => fits(with_({ docs: [{ ...doc, keep: k }] })));
    cuts.docs = keep > 0 ? [{ ...doc, keep }] : [];
  }

  // 2. Issue body.
  if (!fits(cuts) && facts.linkedIssue && facts.linkedIssue.body.length > 0) {
    const body = facts.linkedIssue.body;
    const keep = largestFit(0, body.length, (k) => fits(with_({ issueKeep: k })));
    if (keep >= 0) {
      cuts.issueKeep = keep;
      issueCut = keep < body.length;
    }
  }

  // 3. Callers, from the lowest-ranked group upward.
  if (!fits(cuts) && cuts.callerGroups > 0 && fits(with_({ callerGroups: 0 }))) {
    const full = cuts.callerGroups;
    const keep = largestFit(0, full, (g) => fits(with_({ callerGroups: g })));
    cuts.callerGroups = keep;
    blastCut = keep < full;
  }

  // 4. Description.
  if (!fits(cuts) && facts.description.length > 0) {
    const keep = largestFit(0, facts.description.length, (k) => fits(with_({ descriptionKeep: k })));
    if (keep >= 0) {
      cuts.descriptionKeep = keep;
      descriptionCut = keep < facts.description.length;
    }
  }

  // 5. Files, from the end of Smart Diff order.
  if (!fits(cuts) && facts.files.length > 0) {
    const keep = largestFit(0, facts.files.length, (n) => fits(with_({ filesKept: n })));
    cuts.filesKept = Math.max(0, keep);
    filesCut = cuts.filesKept < facts.files.length;
  }

  const prompt = buildBriefPrompt(renderInput(facts, cuts, unavailable));
  const totalTokens = prompt.messages.reduce((n, m) => n + countTokens(m.content), 0);
  if (totalTokens > budget) return { ok: false, reason: 'input_too_large' };

  const text = (id: string): string => prompt.sections.find((s) => s.id === id)?.text ?? '';
  const status = (input: BriefInputName, id: string, present: boolean, cut: boolean): BudgetStatus => ({
    input,
    status: !present ? 'empty' : cut ? 'truncated' : 'used',
    tokens: present ? countTokens(text(id)) : 0,
  });
  const docTokens = prompt.sections.filter((s) => s.id.startsWith('doc:')).reduce((n, s) => n + countTokens(s.text), 0);
  const statuses: BudgetStatus[] = [
    status('title', 'title', true, false),
    status('description', 'description', facts.description.trim().length > 0, descriptionCut),
    status('linked_issue', 'linked_issue', facts.linkedIssue !== null, issueCut),
    status('intent', 'intent', facts.intent !== null, false),
    status('blast_radius', 'blast_radius', facts.blast !== null, blastCut),
    status('diff_stats', 'diff_stats', facts.files.length > 0, filesCut),
    {
      input: 'project_context',
      status: facts.docs.length === 0 ? 'empty' : cuts.docsCut ? 'truncated' : 'used',
      tokens: docTokens,
    },
  ];
  return { ok: true, messages: prompt.messages, sections: prompt.sections, statuses, totalTokens };
}
