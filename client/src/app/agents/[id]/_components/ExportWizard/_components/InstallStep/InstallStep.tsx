"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Badge, Icon } from "@devdigest/ui";
import { ApiError } from "@/lib/api";
import { GithubLink } from "@/components/github-link";
import type { InstallMethod, InstallResult } from "../../useExportWizard";
import { s } from "./styles";

/** Step 4: choose how to install (open a PR or download a zip); shows the outcome. */
export function InstallStep({
  repo,
  fileCount,
  method,
  onMethod,
  disabled,
  error,
  result,
}: {
  repo: string;
  fileCount: number;
  method: InstallMethod;
  onMethod: (method: InstallMethod) => void;
  /** An install request is in flight. */
  disabled: boolean;
  error: Error | null;
  result: InstallResult | null;
}) {
  const t = useTranslations("ci");
  if (result) {
    return (
      <div style={s.wrap} role="status">
        <div style={s.done}>
          <Icon.CheckCircle size={32} style={{ color: "var(--ok)" }} />
          <div style={s.doneTitle}>
            {result.kind === "pr" ? t("wizard.install.doneTitle") : t("wizard.install.zipDoneTitle")}
          </div>
          <div style={s.doneBody}>
            {result.kind === "pr"
              ? t("wizard.install.doneBody", { repo })
              : t("wizard.install.zipDoneBody", { repo })}
          </div>
          {result.kind === "pr" && (
            <GithubLink href={result.url} style={s.link}>
              {t("wizard.install.doneLink")}
            </GithubLink>
          )}
        </div>
      </div>
    );
  }
  return (
    <div style={s.wrap}>
      <fieldset style={{ border: "none", padding: 0, margin: 0, display: "contents" }} disabled={disabled}>
        <legend style={{ position: "absolute", width: 1, height: 1, overflow: "hidden", clip: "rect(0 0 0 0)" }}>
          {t("wizard.install.optionsLabel")}
        </legend>
        <label style={s.option(method === "pr")}>
          <div style={s.optionHead}>
            <input type="radio" name="ci-install-method" checked={method === "pr"} onChange={() => onMethod("pr")} />
            <Icon.GitPullRequest size={16} />
            {t("wizard.install.openPrTitle")}
            <span style={s.optionAside}>
              <Badge color="var(--accent-text)" bg="var(--accent-bg)">
                {t("wizard.install.recommended")}
              </Badge>
            </span>
          </div>
          <div style={s.optionBody}>{t.rich("wizard.install.openPrBody", {
              repo,
              count: fileCount,
              mono: (chunks) => <span className="mono">{chunks}</span>,
            })}</div>
        </label>
        <label style={s.option(method === "zip")}>
          <div style={s.optionHead}>
            <input type="radio" name="ci-install-method" checked={method === "zip"} onChange={() => onMethod("zip")} />
            <Icon.Copy size={16} />
            {t("wizard.install.zipTitle")}
            <span style={s.optionAside}>{t("wizard.install.zipBody")}</span>
          </div>
        </label>
      </fieldset>
      {error && (
        <div role="alert" style={s.error}>
          {error instanceof ApiError ? error.message : t("wizard.install.errorBody")}
        </div>
      )}
    </div>
  );
}
