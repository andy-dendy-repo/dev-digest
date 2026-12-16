"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { SectionLabel, Button } from "@devdigest/ui";
import { DiffViewer, type DiffCommentApi, type DiffFindingApi } from "@/components/diff-viewer";
import { usePrComments, useCreatePrComment } from "@/lib/hooks/pulls";
import { useSmartDiff } from "@/lib/hooks/smart-diff";
import type { PrFile, ReviewRecord } from "@devdigest/shared";
import { flaggedPaths, groupFilesByRole, groupOfTarget, hasReview } from "./helpers";
import { OrderToggle, type DiffOrder } from "./OrderToggle";
import { SmartDiffGroup } from "./_components/SmartDiffGroup";
import { useDiffFindings } from "./useDiffFindings";
import { useDiffTarget, type DiffTarget } from "./useDiffTarget";
import { s } from "./styles";

interface DiffTabProps {
  prId: string | null;
  filesCount: number;
  files: PrFile[];
  /** The PR's reviews; the latest review per agent is shown inline. */
  reviews: ReviewRecord[];
  /** Inline commenting is offered only on open PRs (GitHub rejects otherwise). */
  canComment?: boolean;
  /** A Brief link's file (and line): opened, outlined and scrolled to. */
  target?: DiffTarget | null;
}

export function DiffTab({ prId, filesCount, files, reviews, canComment, target }: DiffTabProps) {
  const t = useTranslations("prReview");
  const tb = useTranslations("brief");
  const { data: comments } = usePrComments(prId);
  const create = useCreatePrComment(prId);
  const { data: smartDiff, isLoading: smartLoading } = useSmartDiff(prId);
  const diffFindings = useDiffFindings(prId, reviews);
  const [order, setOrder] = React.useState<DiffOrder>("smart");
  // null = follow the default (shown when there are findings); a click or a
  // just-posted comment pins it.
  const [showOverride, setShowOverride] = React.useState<boolean | null>(null);

  const commentCount = comments?.length ?? 0;
  const findingCount = diffFindings.selected.length;
  const showComments = showOverride ?? findingCount > 0;
  const reviewed = hasReview(reviews);

  const commenting: DiffCommentApi = {
    comments: comments ?? [],
    canComment: !!canComment && !!prId,
    showComments,
    posting: create.isPending,
    onSubmit: async (input) => {
      // A failure is toasted once by the global MutationCache handler and
      // rethrown to the composer so it keeps the draft.
      const res = await create.mutateAsync(input);
      setShowOverride(true); // a just-posted comment shouldn't stay hidden
      return res;
    },
  };

  const findings: DiffFindingApi = {
    byPath: diffFindings.byPath,
    flagged: flaggedPaths(smartDiff),
    show: showComments,
    pending: diffFindings.pending,
    onAction: diffFindings.onAction,
    fileHref: diffFindings.fileHref,
  };

  const groups = order === "smart" ? groupFilesByRole(files, smartDiff) : null;
  const targetInDiff = target != null && files.some((f) => f.path === target.file);
  const focusedPath = targetInDiff ? target.file : null;
  const focusedRole = groups && focusedPath ? groupOfTarget(groups, focusedPath) : null;
  useDiffTarget(target, targetInDiff && !(order === "smart" && smartLoading));
  let body: React.ReactNode;
  if (order === "smart" && smartLoading) {
    // Don't mount the flat list while grouping loads: the FileCards would remount (and lose state) once it arrives.
    body = <p style={s.note}>{t("smartDiff.loading")}</p>;
  } else if (groups) {
    body = (
      <div style={s.groups}>
        {groups.map((g) => (
          <SmartDiffGroup
            key={g.role}
            role={g.role}
            files={g.files}
            flaggedCount={g.flaggedCount}
            showFlagged={reviewed}
            commenting={commenting}
            findings={findings}
            focusedPath={g.role === focusedRole ? focusedPath : null}
          />
        ))}
      </div>
    );
  } else {
    body = <DiffViewer files={files} commenting={commenting} findings={findings} focusedPath={focusedPath} />;
  }
  const toggleCount = commentCount + findingCount;

  return (
    <section>
      <SectionLabel
        icon="Code"
        right={
          <div style={s.toolbar}>
            <OrderToggle value={order} onChange={setOrder} />
            {toggleCount > 0 && (
              <Button
                kind="ghost"
                size="sm"
                icon={showComments ? "EyeOff" : "Eye"}
                onClick={() => setShowOverride(!showComments)}
              >
                {t(showComments ? "diff.hideComments" : "diff.showComments", { count: toggleCount })}
              </Button>
            )}
          </div>
        }
      >
        {t("diff.title", { count: filesCount })}
      </SectionLabel>
      {!reviewed && <p style={s.note}>{t("smartDiff.noReviewYet")}</p>}
      {target && !targetInDiff && <p style={s.note}>{tb("notInDiff")}</p>}
      {body}
    </section>
  );
}
