/* VersionsTab — the body history of a skill. Pick a version on the left; see
   what it changed against the one before (shared DiffViewer) or its full text,
   and restore it. A restore saves the old text as a NEW version, so the history
   is append-only and nothing is lost. */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { EmptyState, ErrorState, Skeleton } from "@devdigest/ui";
import type { Skill } from "@devdigest/shared";
import { useSkillVersions } from "@/lib/hooks/skills";
import { bodyDiff, versionDiffs } from "./helpers";
import { VersionList } from "./VersionList";
import { VersionPanel } from "./VersionPanel";
import { s } from "./styles";

export function VersionsTab({ skill, dirty }: { skill: Skill; dirty: boolean }) {
  const t = useTranslations("skills");
  const versions = useSkillVersions(skill.id);
  const [selected, setSelected] = React.useState<number | null>(null);
  const diffs = React.useMemo(() => versionDiffs(versions.data ?? []), [versions.data]);

  let content: React.ReactNode;
  if (versions.isLoading) {
    content = <Skeleton height={240} />;
  } else if (versions.isError) {
    content = <ErrorState body={t("versions.loadError")} onRetry={() => void versions.refetch()} />;
  } else if (!versions.data?.length) {
    content = <EmptyState icon="History" title={t("versions.empty")} />;
  } else {
    const list = versions.data;
    // Newest (current) until the user picks another one.
    const index = Math.max(0, list.findIndex((v) => v.version === selected));
    const current = list[index]!;
    const previous = list[index + 1];
    content = (
      <div style={s.layout}>
        <VersionList
          list={list}
          diffs={diffs}
          activeVersion={current.version}
          currentVersion={skill.version}
          onSelect={setSelected}
        />
        <VersionPanel
          key={current.version}
          skill={skill}
          version={current}
          previous={previous}
          diff={diffs.get(current.version) ?? bodyDiff(previous?.body ?? "", current.body)}
          dirty={dirty}
        />
      </div>
    );
  }

  return (
    <div style={s.wrap}>
      <h2 style={s.h2}>{t("versions.title")}</h2>
      <p style={s.subtitle}>{t("versions.subtitle")}</p>
      {content}
    </div>
  );
}
