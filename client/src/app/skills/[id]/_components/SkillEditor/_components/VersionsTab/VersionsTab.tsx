/* VersionsTab — the body history of a skill. Pick a version on the left; see
   what it changed against the one before (shared DiffViewer) or its full text,
   and restore it. A restore saves the old text as a NEW version, so the history
   is append-only and nothing is lost. */
"use client";

import React from "react";
import { useFormatter, useNow, useTranslations } from "next-intl";
import { Badge, Button, Chip, EmptyState, ErrorState, Skeleton } from "@devdigest/ui";
import type { Skill, SkillVersion } from "@devdigest/shared";
import { DiffViewer } from "@/components/diff-viewer";
import { useRestoreSkillVersion, useSkillVersions } from "@/lib/hooks/skills";
import { useToast } from "@/lib/toast";
import { bodyDiff, type BodyDiff } from "./helpers";
import { s } from "./styles";

type View = "changes" | "full";

export function VersionsTab({ skill, dirty }: { skill: Skill; dirty: boolean }) {
  const t = useTranslations("skills");
  const versions = useSkillVersions(skill.id);
  const [selected, setSelected] = React.useState<number | null>(null);

  // Each version diffed against the one before it (the list is newest first).
  const diffs = React.useMemo(() => {
    const list = versions.data ?? [];
    return new Map(list.map((v, i) => [v.version, bodyDiff(list[i + 1]?.body ?? "", v.body)]));
  }, [versions.data]);

  let content: React.ReactNode;
  if (versions.isLoading) {
    content = <Skeleton height={240} />;
  } else if (versions.isError) {
    content = <ErrorState body={t("versions.loadError")} onRetry={() => void versions.refetch()} />;
  } else if (!versions.data?.length) {
    content = <EmptyState icon="History" title={t("versions.empty")} />;
  } else {
    const list = versions.data;
    const index = Math.max(0, list.findIndex((v) => v.version === selected));
    const current = list[index]!;
    content = (
      <div style={s.layout}>
        <VersionList list={list} diffs={diffs} activeVersion={current.version} skill={skill} onSelect={setSelected} />
        <VersionPanel
          key={current.version}
          skill={skill}
          version={current}
          previous={list[index + 1]}
          diff={diffs.get(current.version)!}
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

function VersionList({
  list,
  diffs,
  activeVersion,
  skill,
  onSelect,
}: {
  list: SkillVersion[];
  diffs: Map<number, BodyDiff>;
  activeVersion: number;
  skill: Skill;
  onSelect: (version: number) => void;
}) {
  const t = useTranslations("skills");
  const format = useFormatter();
  const now = useNow({ updateInterval: 60_000 });
  return (
    <nav aria-label={t("versions.listLabel")} style={s.list}>
      {list.map((v) => {
        const d = diffs.get(v.version);
        const active = v.version === activeVersion;
        const at = new Date(v.created_at);
        return (
          <button
            key={v.version}
            type="button"
            aria-current={active ? "true" : undefined}
            onClick={() => onSelect(v.version)}
            style={{ ...s.row, ...(active ? s.rowActive : null) }}
          >
            <span style={s.rowTop}>
              <span className="mono" style={s.rowVersion}>
                {t("detail.version", { version: v.version })}
              </span>
              {v.version === skill.version && (
                <Badge color="var(--accent)" mono>
                  {t("versions.current")}
                </Badge>
              )}
              {d && (
                <span className="mono tnum" style={{ ...s.rowMeta, ...s.stat }}>
                  <span style={s.add}>+{d.additions}</span>
                  <span style={s.del}>−{d.deletions}</span>
                </span>
              )}
            </span>
            <span style={s.rowMeta}>
              <span title={at.toLocaleString()}>
                {format.relativeTime(at, at > now ? at : now)}
              </span>
              {v.token_count != null && <span>{t("versions.tokens", { count: v.token_count })}</span>}
            </span>
          </button>
        );
      })}
    </nav>
  );
}

function VersionPanel({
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
      { onSuccess: (s) => toast.success(t("versions.restoredToast", { version: version.version, next: s.version })) },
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
          files={[
            { path: `${skill.name}.md`, additions: diff.additions, deletions: diff.deletions, patch: diff.patch },
          ]}
        />
      ) : (
        <pre className="mono" style={s.fullText}>
          {version.body}
        </pre>
      )}
    </section>
  );
}
