import { extractHunkHeaders, type IntentPromptInput } from '@devdigest/reviewer-core';

/**
 * Prompt budget for the intent classifier: per-source caps first, then a TOTAL
 * cap with a fixed cut order (hunk headers → files → description → issues →
 * plans), so the plans and the description outlive the hunk headers.
 * Pure: nothing is mutated, no I/O.
 */
export type BudgetInput = Omit<IntentPromptInput, 'missing'>;

const DESCRIPTION_CAP = 6000;
const ISSUE_BODY_CAP = 3000;
const DOCS_CAP = 24_000;
const MAX_FILES = 100;
const MAX_HUNKS = 20;
const TOTAL_CAP = 60_000;

type File = BudgetInput['files'][number];

const headersOf = (patch: string, max: number): string => extractHunkHeaders(patch, max).join('\n');

const filesSize = (files: File[]): number => files.reduce((n, f) => n + f.path.length + f.patch.length, 0);

const size = (i: BudgetInput): number =>
  i.title.length +
  i.description.length +
  i.issues.reduce((n, x) => n + x.title.length + x.body.length, 0) +
  i.docs.reduce((n, x) => n + x.text.length, 0) +
  filesSize(i.files);

/** Shorten `text` so that it is at most `allowed` chars (never negative). */
const fit = (text: string, allowed: number): string => text.slice(0, Math.max(0, allowed));

export function applyBudget(input: BudgetInput): { input: BudgetInput; truncated: string[] } {
  const truncated = new Set<string>();

  // ---- per-source caps ----
  let description = input.description;
  if (description.length > DESCRIPTION_CAP) {
    description = description.slice(0, DESCRIPTION_CAP);
    truncated.add('description');
  }

  let issues = input.issues.map((i) => {
    if (i.body.length <= ISSUE_BODY_CAP) return i;
    truncated.add(i.id);
    return { ...i, body: i.body.slice(0, ISSUE_BODY_CAP) };
  });

  let remainingDocs = DOCS_CAP;
  let docs: BudgetInput['docs'] = [];
  for (const d of input.docs) {
    const text = d.text.slice(0, remainingDocs);
    remainingDocs -= text.length;
    if (text.length < d.text.length) truncated.add(d.id);
    if (text.length > 0 || d.text.length === 0) docs.push({ ...d, text });
  }

  if (input.files.length > MAX_FILES) truncated.add('files');
  // Only header lines reach the classifier; code lines are dropped here.
  const normalised = (limit: number): File[] =>
    input.files.slice(0, MAX_FILES).map((f) => ({ ...f, patch: headersOf(f.patch, limit) }));
  let files = normalised(MAX_HUNKS);
  const fullHunks = input.files.slice(0, MAX_FILES).some((f) => headersOf(f.patch, Infinity).split('\n').filter(Boolean).length > MAX_HUNKS);
  if (fullHunks) truncated.add('files');

  const current = (): BudgetInput => ({ title: input.title, description, issues, docs, files });

  // ---- TOTAL cap, in cut order ----
  if (size(current()) > TOTAL_CAP) {
    const others = size({ ...current(), files: [] });
    const room = TOTAL_CAP - others;
    truncated.add('files');

    // 1. hunk headers: the largest per-file limit that fits
    let limit = MAX_HUNKS;
    while (limit > 0 && filesSize(normalised(limit)) > room) limit--;
    files = normalised(limit);

    // 2. whole files, from the end
    while (files.length > 0 && filesSize(files) > room) files = files.slice(0, -1);

    // 3. description, 4. issues, 5. plans: only reachable with huge titles/paths
    let over = size(current()) - TOTAL_CAP;
    if (over > 0 && description.length > 0) {
      const next = fit(description, description.length - over);
      over -= description.length - next.length;
      description = next;
      truncated.add('description');
    }
    // Lowest priority goes first: both lists arrive highest-priority first, so trim from the end.
    for (let k = issues.length - 1; k >= 0 && over > 0; k--) {
      const i = issues[k]!;
      const body = fit(i.body, i.body.length - over);
      over -= i.body.length - body.length;
      truncated.add(i.id);
      issues = issues.map((x, idx) => (idx === k ? { ...i, body } : x));
    }
    for (let k = docs.length - 1; k >= 0 && over > 0; k--) {
      const d = docs[k]!;
      const text = fit(d.text, d.text.length - over);
      over -= d.text.length - text.length;
      truncated.add(d.id);
      docs = docs.map((x, idx) => (idx === k ? { ...d, text } : x));
    }
  }

  return { input: current(), truncated: [...truncated] };
}

/** Removes HTML comments, checkbox lines, headings and blank lines: the PR template boilerplate. */
export function stripTemplate(text: string): string {
  return text
    .replace(/<!--[\s\S]*?-->/g, '')
    .split('\n')
    .map((l) => l.trimEnd())
    .filter((l) => l.trim() !== '' && !/^\s*[-*+]\s+\[[ xX]\]/.test(l) && !/^\s*#{1,6}\s/.test(l))
    .join('\n');
}
