/* FileCard — one collapsible file in the diff: header (path, +/- stat, comment
   count) and, when open, its parsed lines plus any outdated comments. */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import type { FindingRecord } from "@devdigest/shared";
import { Icon } from "@devdigest/ui";
import type { PrFile } from "@/lib/types";
import { AUTO_EXPAND_MAX_LINES } from "../constants";
import { lineReactKey, parsePatch, type Line } from "../helpers";
import {
  buildThreads,
  partitionThreads,
  type CommentThread,
  type DiffCommentApi,
} from "../comments";
import { keysForLine, renderedKeysFor } from "../line-anchors";
import { partitionFindings, type DiffFindingApi } from "../findings";
import { s, fs, chevronFor } from "../styles";
import { CodeLine } from "../CodeLine";
import { OutdatedComments } from "../OutdatedComments";
import { OutsidePatchFindings } from "../OutsidePatchFindings";

/** Items (threads or findings) anchored to a given parsed line (RIGHT=new, LEFT=old). */
function itemsForLine<T>(ln: Line, matched: Map<string, T[]>): T[] {
  if (matched.size === 0) return [];
  const out: T[] = [];
  for (const key of keysForLine(ln)) {
    const list = matched.get(key);
    if (list) out.push(...list);
  }
  return out;
}

export function FileCard({
  file,
  commenting,
  findings,
  forceOpen = false,
  focused = false,
}: {
  file: PrFile;
  commenting?: DiffCommentApi;
  findings?: DiffFindingApi;
  /** Open regardless of the large-file rule (a brief link points inside this file). */
  forceOpen?: boolean;
  /** This file is the brief link's target: outlined and programmatically focusable. */
  focused?: boolean;
}) {
  const t = useTranslations("shell");
  const tp = useTranslations("prReview");
  const [open, setOpen] = React.useState(
    forceOpen || (file.additions ?? 0) + (file.deletions ?? 0) <= AUTO_EXPAND_MAX_LINES
  );
  // A later link into this still-mounted, collapsed card opens it (adjusted during render, so the
  // target scroll that follows the commit already sees the expanded body).
  const [prevForceOpen, setPrevForceOpen] = React.useState(forceOpen);
  if (forceOpen !== prevForceOpen) {
    setPrevForceOpen(forceOpen);
    if (forceOpen) setOpen(true);
  }
  const lines = React.useMemo(() => parsePatch(file.patch), [file.patch]);

  const renderedKeys = React.useMemo(() => renderedKeysFor(lines), [lines]);

  // Group this file's comments into threads, then split into ones we can anchor
  // to a rendered line vs. "outdated" (GitHub dropped the line / it's not here).
  const comments = commenting?.comments;
  const { matched, outdated } = React.useMemo(() => {
    if (!comments) return { matched: new Map<string, CommentThread[]>(), outdated: [] };
    const fileThreads = buildThreads(comments.filter((c) => c.path === file.path));
    return partitionThreads(fileThreads, renderedKeys);
  }, [comments, file.path, renderedKeys]);

  // Same split for the file's findings: on a rendered new-side line vs. outside the patch.
  const fileFindings = findings?.byPath.get(file.path);
  const { matched: findingsMatched, outside: findingsOutside } = React.useMemo(() => {
    if (!fileFindings) return { matched: new Map<string, FindingRecord[]>(), outside: [] };
    return partitionFindings(fileFindings, renderedKeys);
  }, [fileFindings, renderedKeys]);

  const commentCount = commenting
    ? commenting.comments.filter((c) => c.path === file.path).length
    : 0;

  return (
    <div
      style={focused ? { ...s.fileCard, ...s.fileCardFocused } : s.fileCard}
      data-diff-file={file.path}
      {...(focused ? { tabIndex: -1 } : {})}
    >
      <div onClick={() => setOpen((o) => !o)} style={s.fileHeader}>
        <Icon.ChevronRight size={13} style={chevronFor(open)} />
        <Icon.FileText size={14} style={s.fileIcon} />
        {findings?.flagged.has(file.path) && (
          <span role="img" aria-label={tp("smartDiff.hasFindings")} style={fs.dot} />
        )}
        <span className="mono" style={s.filePath}>
          {file.path}
        </span>
        <span className="mono tnum" style={s.fileStat}>
          <span style={s.addText}>+{file.additions}</span>{" "}
          <span style={s.delText}>−{file.deletions}</span>
        </span>
        {commentCount > 0 && (
          <span
            style={{ display: "inline-flex", alignItems: "center", gap: 4, fontSize: 12, color: "var(--text-muted)" }}
          >
            <Icon.MessageSquare size={12} />
            {commentCount}
          </span>
        )}
      </div>
      {open && (
        <div style={s.fileBody}>
          {lines.length === 0 ? (
            <div style={s.noDiff}>{t("diffViewer.noDiffText")}</div>
          ) : (
            lines.map((ln) => (
              <CodeLine
                key={lineReactKey(ln)}
                ln={ln}
                path={file.path}
                threads={itemsForLine(ln, matched)}
                commenting={commenting}
                findings={itemsForLine(ln, findingsMatched)}
                findingApi={findings}
              />
            ))
          )}
          {commenting && commenting.showComments && <OutdatedComments threads={outdated} />}
          {findings && findings.show && <OutsidePatchFindings findings={findingsOutside} api={findings} />}
        </div>
      )}
    </div>
  );
}
