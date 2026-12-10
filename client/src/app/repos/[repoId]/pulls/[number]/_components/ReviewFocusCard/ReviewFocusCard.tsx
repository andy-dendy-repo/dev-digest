/* ReviewFocusCard — where to start reading, in order: `file:line — reason`; a click opens Files changed there. */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Badge, SectionLabel, Skeleton } from "@devdigest/ui";
import type { ReviewFocusItem } from "@devdigest/shared";
import { BriefFileRef } from "../BriefFileRef";
import { useBriefFileOpen } from "../BriefFileRef/useBriefFileOpen";
import { s } from "./styles";

const SKELETON_ROWS = [0, 1, 2, 3] as const;

export function ReviewFocusCard({
  items,
  changedPaths,
  onOpenFile,
  loading,
}: {
  items: readonly ReviewFocusItem[];
  changedPaths: readonly string[];
  onOpenFile: (path: string, line: number | null) => void;
  /** The brief is being generated: skeleton list, no count, no empty text. */
  loading?: boolean;
}) {
  const t = useTranslations("brief");
  const { open, missKey } = useBriefFileOpen(changedPaths, onOpenFile);

  return (
    <section style={s.card} aria-label={t("focus.title")}>
      <SectionLabel icon="ListChecks" right={loading ? undefined : <Badge>{items.length}</Badge>}>
        {t("focus.title")}
      </SectionLabel>
      {loading ? (
        <div style={s.skeletonStack}>
          {SKELETON_ROWS.map((i) => (
            <Skeleton key={i} width={`${90 - i * 12}%`} height={14} />
          ))}
        </div>
      ) : items.length === 0 ? (
        <p style={s.muted}>{t("focus.empty")}</p>
      ) : (
        <ol style={s.list}>
          {items.map((item, i) => {
            const ref = `${item.file}:${item.line}`;
            return (
              // The model may repeat a file:line, so the index disambiguates.
              <li key={`${i}-${ref}`} style={s.item}>
                <span aria-hidden style={s.marker}>
                  ▸
                </span>
                <BriefFileRef
                  text={ref}
                  ariaLabel={t("focus.itemLabel", { ref, reason: item.reason })}
                  onOpen={() => open(String(i), item.file, item.line)}
                />
                <span style={s.reason}>{t("focus.reasonLine", { reason: item.reason })}</span>
                {missKey === String(i) && (
                  <p role="status" aria-live="polite" style={s.notice}>
                    {t("notInDiff")}
                  </p>
                )}
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
