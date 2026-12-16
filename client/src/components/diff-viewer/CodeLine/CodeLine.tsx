/* CodeLine — one rendered diff line: gutter number, +/- sign, text, plus the
   hover "+" affordance, any anchored comment threads, and an inline composer. */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Icon, SEV } from "@devdigest/ui";
import type { FindingRecord } from "@devdigest/shared";
import { commentTargetFor, type CommentThread, type DiffCommentApi, cs } from "../comments";
import { type Line } from "../helpers";
import { mostSevere, type DiffFindingApi } from "../findings";
import { s, fs, lineRowFor, lineSignFor, severityBarFor } from "../styles";
import { FindingComments } from "../FindingComments";
import { CommentThreadView } from "../CommentThreadView";
import { InlineComposer } from "../InlineComposer";

export function CodeLine({
  ln,
  path,
  threads,
  commenting,
  findings = [],
  findingApi,
}: {
  ln: Line;
  path: string;
  threads: CommentThread[];
  commenting?: DiffCommentApi;
  /** Findings anchored to this line (new side). */
  findings?: FindingRecord[];
  findingApi?: DiffFindingApi;
}) {
  const [hover, setHover] = React.useState(false);
  const [composing, setComposing] = React.useState(false);
  const t = useTranslations("shell");
  const tp = useTranslations("prReview");

  if (ln.kind === "hunk") {
    return (
      <div className="mono" style={s.hunk}>
        {ln.text}
      </div>
    );
  }

  const sign = ln.kind === "add" ? "+" : ln.kind === "del" ? "−" : "";
  const target = commenting?.canComment ? commentTargetFor(ln) : null;
  const showAdd = hover && !!target && !composing;
  const top = findings.length > 0 ? mostSevere(findings) : null;
  const sev = top ? SEV[top] : null;
  const SevIcon = sev ? Icon[sev.icon] : null;
  const label = top ? tp(`smartDiff.lineLabel.${top}`) : "";

  return (
    <div
      style={cs.rowWrap}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
    >
      <div
        style={{ ...lineRowFor(ln.kind), ...(sev ? severityBarFor(sev.c) : null), ...s.lineScrollMargin }}
        {...(ln.newNo != null ? { "data-new-line": ln.newNo } : {})}
        {...(sev ? { role: "group", "aria-label": tp("smartDiff.lineFindingAria", { label, line: ln.newNo ?? 0 }) } : {})}
      >
        <span className="mono tnum" style={{ ...s.lineNo, position: "relative" }}>
          {showAdd && target && (
            <button
              type="button"
              title={t("diffViewer.addComment")}
              aria-label={t("diffViewer.addComment")}
              onClick={() => setComposing(true)}
              style={cs.addBtn}
            >
              +
            </button>
          )}
          {ln.newNo ?? ln.oldNo ?? ""}
        </span>
        <span className="mono" style={lineSignFor(ln.kind)}>
          {sign}
        </span>
        <span className="mono" style={s.lineText}>
          {ln.text || " "}
        </span>
        {sev && SevIcon && (
          <span style={fs.lineLabel(sev.c)}>
            <SevIcon size={12} />
            {label}
          </span>
        )}
      </div>

      {findingApi && findingApi.show && <FindingComments findings={findings} api={findingApi} label={tp("smartDiff.findingsOnLine", { line: ln.newNo ?? 0 })} />}

      {commenting &&
        commenting.showComments &&
        threads.map((th) => (
          <CommentThreadView key={th.rootId} thread={th} commenting={commenting} path={path} />
        ))}

      {commenting && composing && target && (
        <InlineComposer
          commenting={commenting}
          path={path}
          line={target.line}
          side={target.side}
          onClose={() => setComposing(false)}
        />
      )}
    </div>
  );
}
