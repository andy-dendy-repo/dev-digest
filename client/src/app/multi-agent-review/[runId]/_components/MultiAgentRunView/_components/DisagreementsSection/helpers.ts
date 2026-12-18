import type { AgentColumn, FindingGroup, FindingRecord } from "@devdigest/shared";

/** The groups to show: only the conflicts when the toggle is on. */
export function visibleGroups(groups: readonly FindingGroup[], onlyConflicts: boolean): FindingGroup[] {
  return onlyConflicts ? groups.filter((g) => g.conflict) : [...groups];
}

export interface GroupMember {
  finding: FindingRecord;
  /** Null when the agent was deleted. */
  agentName: string | null;
}

/** The original findings of a group, looked up in the columns (members that are gone are skipped). */
export function membersOf(group: FindingGroup, columns: readonly AgentColumn[]): GroupMember[] {
  return group.members.flatMap((m) => {
    const column = columns.find((c) => c.run_id === m.run_id);
    const finding = column?.findings.find((f) => f.id === m.finding_id);
    return column && finding ? [{ finding, agentName: column.agent_name }] : [];
  });
}

/** True when no column has any finding (nothing to compare). */
export function hasNoFindings(columns: readonly AgentColumn[]): boolean {
  return columns.every((c) => c.findings.length === 0);
}
