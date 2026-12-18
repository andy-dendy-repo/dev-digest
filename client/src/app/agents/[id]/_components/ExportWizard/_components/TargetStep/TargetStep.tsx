"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Badge, FormField, Icon, TextInput } from "@devdigest/ui";
import { useRepos } from "@/lib/hooks/repos";
import { REPO_LIST_ID, TARGETS } from "../../constants";
import { isValidRepo } from "../../helpers";
import { s } from "./styles";

/** Step 1: pick the CI system (GitHub Actions only for now) and the target repository. */
export function TargetStep({ repo, onRepo }: { repo: string; onRepo: (repo: string) => void }) {
  const t = useTranslations("ci");
  const { data: repos } = useRepos();
  const showInvalid = repo.length > 0 && !isValidRepo(repo);
  return (
    <div style={s.wrap}>
      <div style={s.grid}>
        {TARGETS.map(({ key, icon, available }) => {
          const I = Icon[icon];
          return (
            <div key={key} aria-disabled={!available} aria-current={available ? "true" : undefined} style={s.card(available)}>
              <I size={18} />
              <div style={s.cardText}>
                <div style={s.cardTitle}>{t(`wizard.target.${key}`)}</div>
                <div style={s.cardDesc}>{t(`wizard.target.${key}Desc`)}</div>
              </div>
              {available ? (
                <Badge color="var(--accent-text)" bg="var(--accent-bg)">
                  {t("wizard.target.recommended")}
                </Badge>
              ) : (
                <Badge>{t("wizard.target.comingSoon")}</Badge>
              )}
            </div>
          );
        })}
      </div>
      <FormField label={t("wizard.target.repoLabel")} hint={showInvalid ? undefined : t("wizard.target.repoHint")}>
        <TextInput
          value={repo}
          onChange={onRepo}
          placeholder={t("wizard.target.repoPlaceholder")}
          mono
          list={REPO_LIST_ID}
          autoComplete="off"
          spellCheck={false}
          aria-label={t("wizard.target.repoLabel")}
          aria-invalid={showInvalid}
        />
        <datalist id={REPO_LIST_ID}>
          {(repos ?? []).map((r) => (
            <option key={r.id} value={r.full_name} />
          ))}
        </datalist>
        {showInvalid && (
          <div role="alert" style={s.invalid}>
            {t("wizard.target.repoInvalid")}
          </div>
        )}
      </FormField>
    </div>
  );
}
