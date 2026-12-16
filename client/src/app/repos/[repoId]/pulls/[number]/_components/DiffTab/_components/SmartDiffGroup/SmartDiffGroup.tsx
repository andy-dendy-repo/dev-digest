/* SmartDiffGroup — one role bucket of the Files changed tab: a sticky header
   (chevron, role, description, files-with-findings, file count) over its diff. */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Icon } from "@devdigest/ui";
import type { PrFile, SmartDiffRole } from "@devdigest/shared";
import { DiffViewer, type DiffCommentApi, type DiffFindingApi } from "@/components/diff-viewer";
import { COLLAPSED_BY_DEFAULT, ROLE_META } from "./constants";
import { s } from "./styles";

interface SmartDiffGroupProps {
  role: SmartDiffRole;
  files: PrFile[];
  /** Files in this group with at least one finding. */
  flaggedCount: number;
  /** The `● N` counter is meaningful only once a review exists. */
  showFlagged: boolean;
  commenting: DiffCommentApi;
  findings: DiffFindingApi;
  /** The brief link's target file, when it lives in this group: the group opens even if it starts folded. */
  focusedPath?: string | null;
}

export function SmartDiffGroup({ role, files, flaggedCount, showFlagged, commenting, findings, focusedPath }: SmartDiffGroupProps) {
  const t = useTranslations("prReview");
  const headerId = React.useId();
  const forceOpen = focusedPath != null;
  const [open, setOpen] = React.useState(forceOpen || !COLLAPSED_BY_DEFAULT.has(role));
  // A link into this folded group opens it (adjusted during render, before the target scroll).
  const [prevForceOpen, setPrevForceOpen] = React.useState(forceOpen);
  if (forceOpen !== prevForceOpen) {
    setPrevForceOpen(forceOpen);
    if (forceOpen) setOpen(true);
  }
  const meta = ROLE_META[role];
  const toggle = () => setOpen((o) => !o);

  return (
    <div role="region" aria-labelledby={headerId} data-smart-diff-role={role}>
      {/* The whole row toggles on click; the real (keyboard / screen reader)
          control is the button, which stops propagation so it toggles once. */}
      <div onClick={toggle} style={s.header}>
        <button
          id={headerId}
          type="button"
          aria-expanded={open}
          onClick={(e) => {
            e.stopPropagation();
            toggle();
          }}
          style={s.toggle}
        >
          <Icon.ChevronRight size={13} style={s.chevron(open)} />
          <span style={s.square(meta.color)} />
          {t(`smartDiff.${meta.labelKey}`)}
        </button>
        <span style={s.description}>{t(`smartDiff.${meta.descriptionKey}`)}</span>
        <span style={s.spacer} />
        {showFlagged && (
          <span role="img" style={s.flagged(flaggedCount > 0)} aria-label={t("smartDiff.filesWithFindingsAria", { count: flaggedCount })}>
            {t("smartDiff.filesWithFindings", { count: flaggedCount })}
          </span>
        )}
        <span style={s.count}>{t("smartDiff.filesCount", { count: files.length })}</span>
      </div>
      {open && (
        <div style={s.body}>
          <DiffViewer files={files} commenting={commenting} findings={findings} focusedPath={focusedPath} />
        </div>
      )}
    </div>
  );
}
