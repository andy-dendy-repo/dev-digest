/* ContextAttachments — choose and order the project documents attached to an
   agent or a skill. Every change is applied at once and saved through
   PUT /{agents|skills}/:id/context (in click order). Shared by both Context tabs. */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Badge, EmptyState, ErrorState, Icon, Modal, Skeleton, Checkbox } from "@devdigest/ui";
import { ContextDocumentPreview } from "@/components/context-document-preview";
import { ContextTypePill } from "@/components/context-type-pill";
import {
  useContextAttachments,
  useContextListing,
  useSaveContextAttachments,
  type ContextOwnerKind,
} from "@/lib/hooks/project-context";
import { attachedTokens, buildContextRows, filterRows, moveItem, splitPath } from "@/lib/project-context";
import { useActiveRepo } from "@/lib/repo-context";
import { s } from "./styles";

/** Listing cap of the server (`CONTEXT_LISTING_CAP`), shown in the cap notice. */
const LISTING_CAP = 1000;

export function ContextAttachments({
  kind,
  ownerId,
  header,
}: {
  kind: ContextOwnerKind;
  ownerId: string;
  /** Replaces the default title (the skill tab renders its own heading and note). */
  header?: React.ReactNode;
}) {
  const t = useTranslations("context");
  const { repoId } = useActiveRepo();
  // No repository → no documents to list: no query is issued (AC-38).
  const listing = useContextListing(repoId);
  const attachments = useContextAttachments(kind, ownerId, !!repoId);
  const save = useSaveContextAttachments(kind, ownerId);
  const [filter, setFilter] = React.useState("");
  const [dragFrom, setDragFrom] = React.useState<number | null>(null);
  const [dragOver, setDragOver] = React.useState<number | null>(null);
  const [previewPath, setPreviewPath] = React.useState<string | null>(null);

  if (!repoId) return <p style={s.hint}>{t("attachments.noRepo")}</p>;
  if (listing.isLoading || attachments.isLoading) return <Skeleton height={240} />;
  if (listing.isError || attachments.isError || !listing.data || !attachments.data) {
    return <ErrorState body={t("attachments.loadError")} onRetry={() => void (listing.refetch(), attachments.refetch())} />;
  }

  const { documents, truncated, cloning } = listing.data;
  const paths = attachments.data.paths;
  // While cloning every document is absent, so "missing" would be a false alarm.
  const rows = buildContextRows(documents, paths, truncated || cloning);
  const total = documents.length + rows.filter((r) => r.missing).length;
  const filtering = filter.trim().length > 0;
  // Reordering a filtered subset would be ambiguous, so drag/keys work on the full list only.
  const canMove = !filtering;
  const visible = filterRows(rows, filter);
  const move = (from: number, to: number) => {
    if (canMove) save.save(moveItem(paths, from, to));
  };
  const toggle = (path: string, on: boolean) =>
    save.save(on ? [...paths, path] : paths.filter((p) => p !== path));

  return (
    <div style={s.wrap}>
      <div style={s.header}>
        {header ?? <h2 style={s.h2}>{t("attachments.title")}</h2>}
        <Badge color="var(--accent)" bg="var(--accent-bg)">
          {t("attachments.attachedCount", { attached: paths.length, total })}
        </Badge>
        <div style={s.filter}>
          <Icon.Search size={13} style={s.filterIcon} />
          <input
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder={t("attachments.filterPlaceholder")}
            aria-label={t("attachments.filterPlaceholder")}
            style={s.filterInput}
          />
        </div>
      </div>
      <p style={s.hint}>{t("attachments.orderHint")}</p>
      {cloning && (
        <p role="status" style={s.notice}>
          {t("attachments.cloning")}
        </p>
      )}
      {truncated && (
        <p role="status" style={s.notice}>
          {t("attachments.capNotice", { count: LISTING_CAP })}
        </p>
      )}
      {save.isError && (
        <p role="alert" style={s.alert}>
          {t("attachments.saveError")}
        </p>
      )}

      {rows.length === 0 ? (
        <EmptyState icon="FileText" title={t("attachments.empty")} />
      ) : visible.length === 0 ? (
        <p style={s.hint}>{t("attachments.noMatch")}</p>
      ) : (
        <ul style={s.list} aria-label={t("attachments.title")}>
          {rows.map((row, index) => {
            if (!visible.includes(row)) return null;
            const { name, dir } = splitPath(row.path);
            // Attached rows come first, so a row's index is its place in `paths`.
            const draggable = row.attached && canMove;
            return (
              <li
                key={row.path}
                draggable={draggable}
                onDragStart={() => row.attached && setDragFrom(index)}
                onDragOver={(e) => {
                  if (dragFrom === null || !row.attached) return;
                  e.preventDefault();
                  setDragOver(index);
                }}
                onDragLeave={() => setDragOver((o) => (o === index ? null : o))}
                onDrop={(e) => {
                  e.preventDefault();
                  if (dragFrom !== null && row.attached) move(dragFrom, index);
                  setDragFrom(null);
                  setDragOver(null);
                }}
                onDragEnd={() => {
                  setDragFrom(null);
                  setDragOver(null);
                }}
                style={s.row(dragOver === index, row.missing)}
              >
                <Checkbox
                  checked={row.attached}
                  onChange={(on) => toggle(row.path, on)}
                  label={<span style={s.srOnly}>{t("attachments.toggleLabel", { path: row.path })}</span>}
                />
                {row.attached ? (
                  <button
                    type="button"
                    aria-label={t("attachments.moveHandle", { path: row.path })}
                    disabled={!canMove}
                    onKeyDown={(e) => {
                      if (!e.altKey || (e.key !== "ArrowUp" && e.key !== "ArrowDown")) return;
                      e.preventDefault();
                      move(index, e.key === "ArrowUp" ? index - 1 : index + 1);
                    }}
                    style={s.handle(!canMove)}
                  >
                    <Icon.GripVertical size={16} />
                  </button>
                ) : (
                  <span style={s.handleSlot} aria-hidden="true" />
                )}
                <span style={s.file} title={row.path}>
                  <span className="mono" style={s.name}>
                    {name}
                  </span>
                  {dir && (
                    <span className="mono" style={s.dir}>
                      {dir}
                    </span>
                  )}
                </span>
                {row.type && <ContextTypePill type={row.type} />}
                {row.missing && (
                  <span style={s.missing} title={t("attachments.missingTitle")}>
                    {t("attachments.missing")}
                  </span>
                )}
                {!row.missing && (
                  <>
                    <span style={s.tokens}>{row.tokens != null ? t("page.tokens", { count: row.tokens }) : t("page.noTokens")}</span>
                    <button
                      type="button"
                      aria-label={t("attachments.previewLabel", { path: row.path })}
                      onClick={() => setPreviewPath(row.path)}
                      style={s.previewBtn}
                    >
                      <Icon.Eye size={13} />
                      {t("attachments.preview")}
                    </button>
                  </>
                )}
              </li>
            );
          })}
        </ul>
      )}

      <div style={s.footer}>
        <span style={s.footerTokens}>{t("attachments.tokensFooter", { count: attachedTokens(rows) })}</span>
        <span>{t("attachments.untrustedNote")}</span>
      </div>

      {previewPath && (
        <Modal title={<span className="mono">{previewPath}</span>} onClose={() => setPreviewPath(null)}>
          <div style={s.modalBody}>
            <ContextDocumentPreview repoId={repoId} path={previewPath} />
          </div>
        </Modal>
      )}
    </div>
  );
}
