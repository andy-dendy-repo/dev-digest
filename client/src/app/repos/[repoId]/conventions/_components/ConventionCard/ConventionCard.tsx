/* ConventionCard — one extracted convention: the rule (editable inline), its
   evidence (file:lines → GitHub, the snippet, copy), the model's confidence and
   Accept / Reject. Clicking an active decision again returns it to pending. */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Button, IconBtn, MonoLink, ProgressBar, TextInput } from "@devdigest/ui";
import type { ConventionCandidate, ConventionStatus } from "@devdigest/shared";
import { confidenceColor, evidenceLabel } from "../../helpers";
import { s } from "./styles";

export function ConventionCard({
  candidate,
  evidenceHref,
  onStatus,
  onRule,
}: {
  candidate: ConventionCandidate;
  /** GitHub link to the evidence lines; plain text when unknown. */
  evidenceHref?: string;
  onStatus: (status: ConventionStatus) => void;
  onRule: (rule: string) => void;
}) {
  const t = useTranslations("conventions");
  const [draft, setDraft] = React.useState<string | null>(null);
  const [copied, setCopied] = React.useState(false);
  const { status } = candidate;
  const pct = Math.round(candidate.confidence * 100);
  const label = evidenceLabel(candidate);

  const save = () => {
    const rule = draft?.trim();
    if (rule && rule !== candidate.rule) onRule(rule);
    setDraft(null);
  };
  const copy = () => {
    void navigator.clipboard?.writeText(candidate.evidence_snippet).then(() => setCopied(true));
  };

  return (
    <article style={s.card(status)} aria-label={candidate.rule}>
      <div style={s.main}>
        {draft === null ? (
          <div style={s.ruleRow}>
            <h3 style={s.rule(status === "rejected")}>{candidate.rule}</h3>
            <IconBtn icon="Edit" label={t("card.edit")} size={26} onClick={() => setDraft(candidate.rule)} />
          </div>
        ) : (
          <div style={s.editRow}>
            <TextInput value={draft} onChange={setDraft} aria-label={t("card.ruleLabel")} />
            <div style={s.editActions}>
              <Button kind="primary" size="sm" icon="Check" onClick={save} disabled={!draft.trim()}>
                {t("card.save")}
              </Button>
              <Button kind="ghost" size="sm" onClick={() => setDraft(null)}>
                {t("card.cancel")}
              </Button>
            </div>
          </div>
        )}

        {candidate.evidence_path && (
          <div style={s.evidence}>
            <div style={s.evidenceBar}>
              <span className="mono" title={evidenceHref ? t("card.openOnGithub", { path: label }) : undefined}>
                {evidenceHref ? <MonoLink href={evidenceHref}>{label}</MonoLink> : label}
              </span>
              <IconBtn icon={copied ? "Check" : "Copy"} label={copied ? t("card.copied") : t("card.copy")} size={26} onClick={copy} />
            </div>
            <pre className="mono" style={s.snippet}>
              {candidate.evidence_snippet}
            </pre>
          </div>
        )}

        <div style={s.confidence}>
          <span>{t("card.confidence")}</span>
          <div style={s.bar}>
            <ProgressBar value={pct} color={confidenceColor(candidate.confidence)} />
          </div>
          <span className="mono tnum">{pct}%</span>
        </div>
      </div>

      <div style={s.side}>
        <Button
          kind={status === "accepted" ? "primary" : "secondary"}
          icon="Check"
          full
          aria-pressed={status === "accepted"}
          onClick={() => onStatus(status === "accepted" ? "pending" : "accepted")}
        >
          {status === "accepted" ? t("card.accepted") : t("card.accept")}
        </Button>
        <Button
          kind={status === "rejected" ? "danger" : "secondary"}
          icon="X"
          full
          aria-pressed={status === "rejected"}
          onClick={() => onStatus(status === "rejected" ? "pending" : "rejected")}
        >
          {status === "rejected" ? t("card.rejected") : t("card.reject")}
        </Button>
      </div>
    </article>
  );
}
