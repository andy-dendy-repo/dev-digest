import type { AgentColumn, FindingGroup, FindingRecord, GroupTake, Severity } from '@devdigest/shared';

/**
 * Group the findings several agents raised at the same place (no I/O, no model).
 *
 * Two findings of finished columns match when they share a file, their line
 * ranges overlap or touch (gap of 0 lines), and they have the same category or
 * titles with a token Jaccard of at least 0.5. A group is a connected component
 * of that relation, so a finding joins a group when it matches any member.
 */

const SEVERITY_RANK: Record<Severity, number> = { CRITICAL: 0, WARNING: 1, SUGGESTION: 2 };
const NOTE_MAX = 120;
const TITLE_JACCARD_MIN = 0.5;

interface Entry {
  finding: FindingRecord;
  column: AgentColumn;
  tokens: Set<string>;
}

function tokens(title: string): Set<string> {
  return new Set(title.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((t) => t.length > 0));
}

function jaccard(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 && b.size === 0) return 0;
  let shared = 0;
  for (const t of a) if (b.has(t)) shared++;
  return shared / (a.size + b.size - shared);
}

function matches(a: Entry, b: Entry): boolean {
  if (a.finding.file !== b.finding.file) return false;
  if (a.finding.start_line > b.finding.end_line + 1 || b.finding.start_line > a.finding.end_line + 1) {
    return false;
  }
  return a.finding.category === b.finding.category || jaccard(a.tokens, b.tokens) >= TITLE_JACCARD_MIN;
}

/** Name A–Z, nameless last. */
function byName(a: string | null, b: string | null): number {
  if (a === b) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return a.localeCompare(b);
}

/** Most severe first; ties by agent name A–Z, then finding id. */
function bySeverity(a: Entry, b: Entry): number {
  return (
    SEVERITY_RANK[a.finding.severity] - SEVERITY_RANK[b.finding.severity] ||
    byName(a.column.agent_name, b.column.agent_name) ||
    (a.finding.id < b.finding.id ? -1 : a.finding.id > b.finding.id ? 1 : 0)
  );
}

export function groupFindings(columns: AgentColumn[]): FindingGroup[] {
  const entries: Entry[] = [];
  for (const column of columns) {
    if (column.status !== 'done') continue;
    for (const finding of column.findings) entries.push({ finding, column, tokens: tokens(finding.title) });
  }

  // Union-find over the match relation.
  const parent = entries.map((_, i) => i);
  const find = (i: number): number => {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]!]!;
      i = parent[i]!;
    }
    return i;
  };
  for (let i = 0; i < entries.length; i++) {
    for (let j = i + 1; j < entries.length; j++) {
      if (matches(entries[i]!, entries[j]!)) parent[find(j)] = find(i);
    }
  }
  const components = new Map<number, Entry[]>();
  entries.forEach((entry, i) => {
    const root = find(i);
    const members = components.get(root);
    if (members) members.push(entry);
    else components.set(root, [entry]);
  });

  return [...components.values()]
    .map((members) => ({
      group: buildGroup(members, columns),
      rank: Math.min(...members.map((m) => SEVERITY_RANK[m.finding.severity])),
    }))
    .sort(
      (a, b) =>
        Number(b.group.conflict) - Number(a.group.conflict) ||
        a.rank - b.rank ||
        (a.group.file < b.group.file ? -1 : a.group.file > b.group.file ? 1 : 0) ||
        a.group.line - b.group.line ||
        (a.group.id < b.group.id ? -1 : a.group.id > b.group.id ? 1 : 0),
    )
    .map((x) => x.group);
}

function buildGroup(members: Entry[], columns: AgentColumn[]): FindingGroup {
  const sorted = [...members].sort(bySeverity);
  const ids = members.map((m) => m.finding.id).sort();

  const takes: GroupTake[] = columns.map((column) => {
    if (column.status !== 'done') {
      return { run_id: column.run_id, agent_name: column.agent_name, take: 'no_result', note: null };
    }
    const own = sorted.filter((m) => m.column === column);
    const top = own[0];
    if (!top) {
      return { run_id: column.run_id, agent_name: column.agent_name, take: 'did_not_flag', note: null };
    }
    return {
      run_id: column.run_id,
      agent_name: column.agent_name,
      take: top.finding.severity,
      note: top.finding.title.slice(0, NOTE_MAX),
    };
  });

  const flagged = takes.filter((t) => t.take !== 'did_not_flag' && t.take !== 'no_result');
  const conflict =
    takes.some((t) => t.take === 'did_not_flag') || new Set(flagged.map((t) => t.take)).size > 1;

  return {
    id: ids[0]!,
    file: sorted[0]!.finding.file,
    line: Math.min(...members.map((m) => m.finding.start_line)),
    title: sorted[0]!.finding.title,
    conflict,
    members: members.map((m) => ({
      finding_id: m.finding.id,
      run_id: m.column.run_id,
      agent_id: m.column.agent_id,
    })),
    takes,
  };
}
