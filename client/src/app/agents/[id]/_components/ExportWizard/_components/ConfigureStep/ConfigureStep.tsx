"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Badge, Icon } from "@devdigest/ui";
import type { CiFailOn, CiPostAs, CiPreview, CiSecretStatus, CiTrigger } from "@devdigest/shared";
import { OPENROUTER_SECRET, POST_AS_VALUES, TRIGGER_VALUES } from "../../constants";
import { s } from "./styles";

const STATUS_COLOR: Record<CiSecretStatus, string> = {
  set: "var(--ok)",
  auto: "var(--ok)",
  not_set: "var(--warn)",
  unknown: "var(--text-muted)",
};

/** Step 3: triggers, expected secrets (status only, never a value), post-as and the fail-on note. */
export function ConfigureStep({
  repo,
  triggers,
  postAs,
  secrets,
  failOn,
  locked,
  onToggleTrigger,
  onPostAs,
}: {
  repo: string;
  triggers: readonly CiTrigger[];
  postAs: CiPostAs;
  secrets: CiPreview["secrets"];
  failOn: CiFailOn;
  /** The workflow was edited in Preview: it ships as written, so these controls are inert. */
  locked: boolean;
  onToggleTrigger: (trigger: CiTrigger) => void;
  onPostAs: (postAs: CiPostAs) => void;
}) {
  const t = useTranslations("ci");
  const needsHint = secrets.some(
    (x) => x.name === OPENROUTER_SECRET && (x.status === "not_set" || x.status === "unknown"),
  );
  return (
    <div style={s.wrap}>
      {locked && (
        <div role="status" style={s.locked}>
          {t("wizard.configure.editedNote")}
        </div>
      )}
      <div>
        <div style={s.label}>{t("wizard.configure.trigger")}</div>
        <div style={s.triggers}>
          {TRIGGER_VALUES.map((tr) => {
            const on = triggers.includes(tr);
            return (
              <label key={tr} style={s.trigger(on, locked)}>
                <input
                  type="checkbox"
                  checked={on}
                  disabled={locked}
                  onChange={() => onToggleTrigger(tr)}
                />
                <span className="mono">{t(`wizard.configure.triggers.${tr}`)}</span>
              </label>
            );
          })}
        </div>
      </div>

      <div>
        <div style={s.label}>{t("wizard.configure.secretsTitle")}</div>
        <div style={s.secrets}>
          {secrets.map((x) => (
            <div key={x.name} style={s.secretRow}>
              <span className="mono">{x.name}</span>
              <span style={s.secretDesc}>
                {x.name === "OPENROUTER_API_KEY" || x.name === "GITHUB_TOKEN"
                  ? t(`wizard.configure.secretDesc.${x.name}`)
                  : null}
              </span>
              <Badge dot color={STATUS_COLOR[x.status]}>
                {t(`wizard.configure.secretStatus.${x.status}`)}
              </Badge>
            </div>
          ))}
        </div>
        <div style={s.hint}>{t("wizard.configure.secretsNote")}</div>
        {needsHint && (
          <div style={s.hint}>
            {t("wizard.configure.secretHint", { name: OPENROUTER_SECRET })}
            <code className="mono" style={s.command}>
              {t("wizard.configure.secretCommand", { name: OPENROUTER_SECRET, repo })}
            </code>
          </div>
        )}
      </div>

      <fieldset style={{ border: "none", padding: 0, margin: 0 }} disabled={locked}>
        <legend style={s.label}>{t("wizard.configure.postResults")}</legend>
        <div style={s.radios}>
          {POST_AS_VALUES.map((v) => (
            <label key={v} style={s.radio(locked)}>
              <input type="radio" name="ci-post-as" checked={postAs === v} onChange={() => onPostAs(v)} />
              {t(`wizard.configure.postAs.${v}`)}
              {v === "github_review" && <Badge color="var(--accent-text)" bg="var(--accent-bg)">{t("wizard.configure.recommended")}</Badge>}
            </label>
          ))}
        </div>
      </fieldset>

      <div style={s.info}>
        <Icon.Info size={16} />
        <span>{t.rich("wizard.configure.failOn", { value: failOn, b: (chunks) => <strong>{chunks}</strong> })}</span>
      </div>
    </div>
  );
}
