/* FindingCard — ported from findings.jsx (createElement → TSX).
   Severity icon+label, category, file:line, confidence, markdown rationale +
   suggestion, accept/dismiss actions. Accept/dismiss reflect persisted
   timestamps. */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import {
  Icon,
  SeverityBadge,
  CategoryTag,
  MonoLink,
  ConfidenceNum,
  Button,
  Markdown,
  type Severity,
  type Category,
} from "@devdigest/ui";
import type { FindingRecord, FindingActionKind } from "@devdigest/shared";
import { SEV_COLOR, SEV_COLOR_FALLBACK } from "./constants";
import { lineLabel } from "./helpers";
import { s } from "./styles";

export function FindingCard({
  f,
  focused,
  defaultExpanded,
  onAction,
  pending,
  fileHref,
  extraActions,
}: {
  f: FindingRecord;
  focused?: boolean;
  defaultExpanded?: boolean;
  onAction?: (action: FindingActionKind, reply?: string) => void;
  pending?: boolean;
  /** github.com link to the finding's lines; omitted → the file:line is plain text. */
  fileHref?: string;
  /** Extra buttons rendered after Dismiss (e.g. Learn / Turn into eval case). */
  extraActions?: React.ReactNode;
}) {
  const t = useTranslations("prReview");
  const [expanded, setExpanded] = React.useState(defaultExpanded ?? false);
  const sevColor = SEV_COLOR[f.severity] ?? SEV_COLOR_FALLBACK;
  const accepted = !!f.accepted_at;
  const dismissed = !!f.dismissed_at;
  const muted = accepted || dismissed;

  return (
    <div data-finding-id={f.id} style={s.card(!!focused, sevColor, muted)}>
      <div style={s.header}>
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded((e) => !e)}
          style={s.toggle}
        >
          <span style={s.badgeWrap}>
            <SeverityBadge severity={f.severity as Severity} compact />
          </span>
          <span style={s.headerMain}>
            <span style={s.titleRow}>
              <span style={s.title(muted, dismissed)}>{f.title}</span>
              <CategoryTag category={f.category as Category} />
              {accepted && <span style={s.acceptedTag}>{t("finding.accepted")}</span>}
              {dismissed && <span style={s.dismissedTag}>{t("finding.dismissed")}</span>}
              {f.scope === "out" && <span style={s.outOfScopeTag}>{t("finding.outOfScope")}</span>}
            </span>
          </span>
          <Icon.ChevronDown size={16} style={s.chevron(expanded)} />
        </button>
        <div style={s.metaRow}>
          <MonoLink href={fileHref}>
            {f.file}:{lineLabel(f)}
          </MonoLink>
          <ConfidenceNum value={f.confidence} />
        </div>
      </div>

      {expanded && (
        <div style={s.body}>
          <div style={s.prose}>
            <Markdown>{f.rationale}</Markdown>
          </div>
          {f.suggestion && (
            <div style={s.suggestionWrap}>
              <div style={s.suggestionLabel}>{t("finding.suggestedFix")}</div>
              <div style={s.prose}>
                <Markdown>{f.suggestion}</Markdown>
              </div>
            </div>
          )}

          <div style={s.actions}>
            <Button
              kind="secondary"
              size="sm"
              icon="Check"
              disabled={pending}
              active={accepted}
              onClick={() => onAction?.("accept")}
            >
              {t("finding.accept")}
            </Button>
            <Button
              kind="ghost"
              size="sm"
              icon="X"
              disabled={pending}
              active={dismissed}
              onClick={() => onAction?.("dismiss")}
            >
              {t("finding.dismiss")}
            </Button>
            {extraActions}
          </div>
        </div>
      )}
    </div>
  );
}
