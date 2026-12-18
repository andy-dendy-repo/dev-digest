/* DisagreementsSection — "Where agents disagree": one card per finding group
   with a cell per agent (severity + note, "did not flag" or "no result"), a
   "Show only conflicts" toggle, and an expandable list of the original findings. */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Icon, SeverityBadge, Toggle } from "@devdigest/ui";
import type { AgentColumn, FindingGroup, GroupTake } from "@devdigest/shared";
import { hasNoFindings, membersOf, visibleGroups } from "./helpers";
import { s } from "./styles";

function TakeCell({ take }: { take: GroupTake }) {
  const t = useTranslations("runs");
  return (
    <div style={s.cell}>
      <div style={s.agent}>{take.agent_name ?? t("multiAgent.unknownAgent")}</div>
      {take.take === "did_not_flag" || take.take === "no_result" ? (
        <span style={s.none}>
          <span style={s.dot} aria-hidden="true" />
          {take.take === "did_not_flag" ? t("conflicts.didNotFlag") : t("conflicts.noResult")}
        </span>
      ) : (
        <span>
          <SeverityBadge severity={take.take} />
        </span>
      )}
      {take.note && <div style={s.noteText}>{take.note}</div>}
    </div>
  );
}

function GroupCard({ group, columns }: { group: FindingGroup; columns: readonly AgentColumn[] }) {
  const t = useTranslations("runs");
  const [open, setOpen] = React.useState(false);
  const membersId = `mar-group-${group.id}`;

  return (
    <div style={s.card} data-testid="finding-group">
      <button
        type="button"
        style={s.cardHead}
        aria-expanded={open}
        aria-controls={open ? membersId : undefined}
        onClick={() => setOpen((o) => !o)}
      >
        <Icon.Code size={13} />
        <span className="mono" style={s.file}>
          {group.file}:{group.line}
        </span>
        <span style={s.groupTitle}>{group.title}</span>
        <Icon.ChevronDown size={16} style={s.chevron(open)} />
      </button>
      <div style={s.cells}>
        {group.takes.map((take) => (
          <TakeCell key={take.run_id} take={take} />
        ))}
      </div>
      {open && (
        <ul id={membersId} style={s.members} aria-label={t("conflicts.membersLabel")}>
          {membersOf(group, columns).map(({ finding, agentName }) => (
            <li key={finding.id} style={s.member}>
              <strong>{agentName ?? t("multiAgent.unknownAgent")}</strong>
              <SeverityBadge severity={finding.severity} />
              <span>{finding.title}</span>
              <span className="mono" style={s.memberFile}>
                {finding.file}:{finding.start_line}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function DisagreementsSection({
  groups,
  columns,
}: {
  groups: readonly FindingGroup[];
  columns: readonly AgentColumn[];
}) {
  const t = useTranslations("runs");
  const [onlyConflicts, setOnlyConflicts] = React.useState(false);
  const shown = visibleGroups(groups, onlyConflicts);
  const running = columns.some((c) => c.status === "running");

  return (
    <section style={s.wrap} aria-label={t("conflicts.title")}>
      <div style={s.head}>
        <h2 style={s.title}>
          <Icon.Activity size={13} />
          {t("conflicts.title")}
        </h2>
        <label style={s.toggle}>
          <span>{t("conflicts.onlyConflicts")}</span>
          <Toggle on={onlyConflicts} onChange={setOnlyConflicts} />
        </label>
      </div>
      {running && <div style={s.note}>{t("conflicts.updating")}</div>}
      {shown.length > 0 ? (
        <div style={s.list} role="list" aria-label={t("conflicts.listLabel")}>
          {shown.map((g) => (
            <div key={g.id} role="listitem">
              <GroupCard group={g} columns={columns} />
            </div>
          ))}
        </div>
      ) : (
        <div style={s.empty}>
          {hasNoFindings(columns) ? t("conflicts.noFindings") : t("conflicts.empty")}
        </div>
      )}
    </section>
  );
}
