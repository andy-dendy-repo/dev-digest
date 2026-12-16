/* RiskAreas — the model's risks for this PR, inside the Intent card: severity icon, title,
   file refs (open in Files changed) and a chevron that reveals the plain-text explanation. */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Icon, SectionLabel, Skeleton } from "@devdigest/ui";
import type { Risk } from "@devdigest/shared";
import { BriefFileRef, parseBriefRef, useBriefFileOpen } from "../BriefFileRef";
import { KIND_ICON, SEVERITY_META } from "./constants";
import { s } from "./styles";

const SKELETON_ROWS = [0, 1, 2] as const;

function RiskRow({
  risk,
  notInDiff,
  onOpenRef,
}: {
  risk: Risk;
  notInDiff: boolean;
  onOpenRef: (path: string, line: number | null) => void;
}) {
  const t = useTranslations("brief");
  const [open, setOpen] = React.useState(false);
  const meta = SEVERITY_META[risk.severity];
  const KindIcon = Icon[KIND_ICON[risk.kind.toLowerCase()] ?? meta.icon];
  const Chevron = Icon.ChevronDown;

  return (
    <li style={s.row}>
      <div style={s.chip}>
        <div style={s.cellMain}>
          <div style={s.titleLine}>
            <KindIcon size={16} style={s.icon(meta.color)} aria-hidden />
            <span style={s.title}>{risk.title}</span>
            <span style={s.srOnly}>{t(`risks.severity.${risk.severity}`)}</span>
          </div>
          <div style={s.refs}>
            {risk.file_refs.map((ref, i) => {
              const { path, line } = parseBriefRef(ref);
              return (
                <BriefFileRef
                  key={`${i}-${ref}`}
                  text={ref}
                  ariaLabel={t("risks.refLabel", { ref })}
                  onOpen={() => onOpenRef(path, line)}
                />
              );
            })}
          </div>
        </div>
        <div style={s.cellAction}>
          <button
            type="button"
            aria-expanded={open}
            aria-label={t(open ? "risks.collapse" : "risks.expand", { title: risk.title })}
            onClick={() => setOpen((o) => !o)}
            style={s.chevron}
          >
            <Chevron size={16} style={s.chevronIcon(open)} aria-hidden />
          </button>
        </div>
      </div>
      {open && <p style={s.explanation}>{risk.explanation}</p>}
      {notInDiff && (
        <p role="status" aria-live="polite" style={s.notice}>
          {t("notInDiff")}
        </p>
      )}
    </li>
  );
}

export function RiskAreas({
  risks,
  changedPaths,
  onOpenFile,
  loading,
}: {
  risks: readonly Risk[];
  changedPaths: readonly string[];
  onOpenFile: (path: string, line: number | null) => void;
  /** The brief is being generated: skeleton rows instead of the list or the empty text. */
  loading?: boolean;
}) {
  const t = useTranslations("brief");
  const { open, missKey } = useBriefFileOpen(changedPaths, onOpenFile);

  return (
    <div>
      <SectionLabel icon="AlertTriangle">{t("risks.title")}</SectionLabel>
      {loading ? (
        <div style={s.list}>
          {SKELETON_ROWS.map((i) => (
            <div key={i} style={s.skeletonRow}>
              <Skeleton width="60%" height={14} />
              <Skeleton width="40%" height={12} />
            </div>
          ))}
        </div>
      ) : risks.length === 0 ? (
        <p style={s.muted}>{t("risks.empty")}</p>
      ) : (
        <ul style={s.list}>
          {risks.map((risk, i) => (
            <RiskRow
              // The list is static per brief and the model may repeat a title, so the index disambiguates.
              key={`${i}-${risk.title}`}
              risk={risk}
              notInDiff={missKey === String(i)}
              onOpenRef={(path, line) => open(String(i), path, line)}
            />
          ))}
        </ul>
      )}
    </div>
  );
}
