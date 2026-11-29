/* VersionList — one row per body version (newest first): vN, a "current"
   badge, +/− lines against the previous version, age and prompt tokens. */
"use client";

import React from "react";
import { useFormatter, useNow, useTranslations } from "next-intl";
import { Badge } from "@devdigest/ui";
import type { SkillVersion } from "@devdigest/shared";
import type { BodyDiff } from "./helpers";
import { s } from "./styles";

export function VersionList({
  list,
  diffs,
  activeVersion,
  currentVersion,
  onSelect,
}: {
  list: SkillVersion[];
  diffs: Map<number, BodyDiff>;
  activeVersion: number;
  currentVersion: number;
  onSelect: (version: number) => void;
}) {
  const t = useTranslations("skills");
  const format = useFormatter();
  // Explicit `now` (refreshed each minute) keeps "5 minutes ago" stable across renders.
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
              {v.version === currentVersion && (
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
              {/* Client-only data (fetched in the browser), so the local time zone is safe here. */}
              <span title={at.toLocaleString()}>{format.relativeTime(at, at > now ? at : now)}</span>
              <span>{t("versions.tokens", { count: v.token_count })}</span>
            </span>
          </button>
        );
      })}
    </nav>
  );
}
