/* VersionPanel — one version: what it changed against the previous one (or its
   full text) and Restore. Restore asks first, naming the new version number and
   warning about unsaved Config edits (the editor remounts on the new version). */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Button, Chip } from "@devdigest/ui";
import type { Skill, SkillVersion } from "@devdigest/shared";
import { DiffViewer } from "@/components/diff-viewer";
import { useRestoreSkillVersion } from "@/lib/hooks/skills";
import { useToast } from "@/lib/toast";
import type { BodyDiff } from "./helpers";
import { s } from "./styles";

type View = "changes" | "full";

export function VersionPanel({
  skill,
  version,
  previous,
  diff,
  dirty,
}: {
  skill: Skill;
  version: SkillVersion;
  previous: SkillVersion | undefined;
  diff: BodyDiff;
  dirty: boolean;
}) {
  const t = useTranslations("skills");
  const toast = useToast();
  const restore = useRestoreSkillVersion();
  const [view, setView] = React.useState<View>("changes");
  const isCurrentText = version.body === skill.body;

  const onRestore = () => {
    const message = [
      t("versions.confirmRestore", { version: version.version, next: skill.version + 1 }),
      dirty ? t("versions.confirmDiscard") : null,
    ]
      .filter(Boolean)
      .join("\n\n");
    if (!window.confirm(message)) return;
    restore.mutate(
      { id: skill.id, version: version.version },
      {
        onSuccess: (restored) =>
          toast.success(t("versions.restoredToast", { version: version.version, next: restored.version })),
      },
    );
  };

  return (
    <section style={s.panel} aria-label={t("detail.version", { version: version.version })}>
      <div style={s.panelHead}>
        <span className="mono" style={s.panelTitle}>
          {t("detail.version", { version: version.version })}
        </span>
        <span style={s.muted}>
          {previous ? t("versions.comparedTo", { version: previous.version }) : t("versions.firstVersion")}
        </span>
        <span style={s.spacer} />
        <div style={s.views}>
          <Chip icon="GitCommit" active={view === "changes"} onClick={() => setView("changes")}>
            {t("versions.changes")}
          </Chip>
          <Chip icon="FileText" active={view === "full"} onClick={() => setView("full")}>
            {t("versions.fullText")}
          </Chip>
        </div>
        <Button
          kind="secondary"
          size="sm"
          icon="History"
          onClick={onRestore}
          disabled={isCurrentText || restore.isPending}
          title={isCurrentText ? t("versions.isCurrent") : undefined}
        >
          {restore.isPending ? t("versions.restoring") : t("versions.restore", { version: version.version })}
        </Button>
      </div>
      {view === "changes" ? (
        <DiffViewer
          files={[{ path: `${skill.name}.md`, additions: diff.additions, deletions: diff.deletions, patch: diff.patch }]}
        />
      ) : (
        <pre className="mono" style={s.fullText}>
          {version.body}
        </pre>
      )}
    </section>
  );
}
