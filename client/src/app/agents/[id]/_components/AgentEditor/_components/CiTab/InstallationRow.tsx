"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Badge, Icon } from "@devdigest/ui";
import type { CiInstallation } from "@devdigest/shared";
import { CiVerdict } from "@/components/ci-verdict";
import { GithubLink } from "@/components/github-link";
import { RelativeTime } from "@/components/relative-time";
import { installationStamp } from "./helpers";
import { s } from "./styles";

/** One installation: repository, target, workflow version, latest run status and age. */
export function InstallationRow({ inst }: { inst: CiInstallation }) {
  const t = useTranslations("ci");
  return (
    <div style={s.row}>
      <Icon.GitBranch size={16} style={s.rowIcon} />
      <span className="mono" style={s.rowRepo}>
        {inst.repo}
      </span>
      <div style={s.rowMeta}>
        <GithubLink href={inst.pr_url} style={s.link}>
          {t("github.viewPr")}
        </GithubLink>
        {inst.workflow_version != null && (
          <span className="mono" style={s.muted}>
            {t("tab.version", { version: inst.workflow_version })}
          </span>
        )}
        <Badge icon="Workflow" mono>
          {t("github.actions")}
        </Badge>
        {inst.last_run ? <CiVerdict verdict={inst.last_run.verdict} /> : <span style={s.muted}>{t("tab.noRuns")}</span>}
        <span style={s.muted}>
          <RelativeTime iso={installationStamp(inst)} />
        </span>
      </div>
    </div>
  );
}
