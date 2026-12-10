import type { PrBriefAnswer, Risk } from '@devdigest/shared';
import {
  MAX_FOCUS_REASON_CHARS,
  MAX_REVIEW_FOCUS,
  MAX_RISKS,
  MAX_RISK_EXPLANATION_CHARS,
  MAX_RISK_TITLE_CHARS,
  MAX_SUMMARY_CHARS,
} from './domain.js';

export interface ValidatedAnswer {
  summary: string;
  risks: Risk[];
  review_focus: { file: string; line: number; reason: string }[];
  dropped: { risks: number; risk_refs: number; review_focus: number };
}

/** Strips ONE leading `./` or `/`; any other difference (case, extension) stays a mismatch. */
export function normalizePath(path: string): string {
  if (path.startsWith('./')) return path.slice(2);
  if (path.startsWith('/')) return path.slice(1);
  return path;
}

const REF = /^(.+?)(?::(\d+)(?:-(\d+))?)?$/;

/** `path`, `path:N` or `path:N-M` with 1 <= N <= M; null for anything else. */
export function parseFileRef(ref: string): { path: string; suffix: string } | null {
  const m = REF.exec(ref);
  if (!m) return null;
  const [, path, from, to] = m;
  if (from !== undefined) {
    const n = Number(from);
    if (n < 1) return null;
    if (to !== undefined && Number(to) < n) return null;
  }
  const suffix = from === undefined ? '' : to === undefined ? `:${from}` : `:${from}-${to}`;
  return { path: path!, suffix };
}

/** Cuts at the last whitespace within `max` chars and appends `…`; the result is at most `max` long. */
export function truncateWords(text: string, max: number): string {
  if (text.length <= max) return text;
  const head = text.slice(0, max);
  let cut = -1;
  for (let i = head.length - 1; i >= 0; i--) {
    if (/\s/.test(head[i]!)) {
      cut = i;
      break;
    }
  }
  const kept = cut > 0 ? head.slice(0, cut).trimEnd() : text.slice(0, max - 1);
  return `${kept}…`;
}

/**
 * The model's answer is untrusted: keep only references to files of the PR (or its blast map),
 * drop what is left empty, cap the counts and the text lengths. Pure.
 */
export function validateAnswer(answer: PrBriefAnswer, allowed: ReadonlySet<string>): ValidatedAnswer {
  let droppedRisks = 0;
  let droppedRefs = 0;
  let droppedFocus = 0;

  const risks: Risk[] = [];
  for (const risk of answer.risks) {
    const refs: string[] = [];
    for (const ref of risk.file_refs) {
      const parsed = parseFileRef(ref);
      const path = parsed ? normalizePath(parsed.path) : null;
      if (parsed && path !== null && allowed.has(path)) refs.push(`${path}${parsed.suffix}`);
      else droppedRefs++;
    }
    if (refs.length === 0) droppedRisks++;
    else risks.push({ ...risk, file_refs: refs });
  }

  const focus: ValidatedAnswer['review_focus'] = [];
  for (const item of answer.review_focus) {
    const file = normalizePath(item.file);
    if (allowed.has(file) && Number.isInteger(item.line) && item.line >= 1) {
      focus.push({ file, line: item.line, reason: item.reason });
    } else {
      droppedFocus++;
    }
  }

  droppedRisks += Math.max(0, risks.length - MAX_RISKS);
  droppedFocus += Math.max(0, focus.length - MAX_REVIEW_FOCUS);

  return {
    summary: truncateWords(answer.summary, MAX_SUMMARY_CHARS),
    risks: risks.slice(0, MAX_RISKS).map((r) => ({
      ...r,
      title: truncateWords(r.title, MAX_RISK_TITLE_CHARS),
      explanation: truncateWords(r.explanation, MAX_RISK_EXPLANATION_CHARS),
    })),
    review_focus: focus
      .slice(0, MAX_REVIEW_FOCUS)
      .map((f) => ({ ...f, reason: truncateWords(f.reason, MAX_FOCUS_REASON_CHARS) })),
    dropped: { risks: droppedRisks, risk_refs: droppedRefs, review_focus: droppedFocus },
  };
}
