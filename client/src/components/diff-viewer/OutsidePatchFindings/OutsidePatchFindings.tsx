/* OutsidePatchFindings — footer for findings whose line isn't in this file's patch. */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import type { FindingRecord } from "@devdigest/shared";
import { cs } from "../comments";
import { fs } from "../styles";
import type { DiffFindingApi } from "../findings";
import { FindingComments } from "../FindingComments";

export function OutsidePatchFindings({ findings, api }: { findings: FindingRecord[]; api: DiffFindingApi }) {
  const t = useTranslations("prReview");
  if (findings.length === 0) return null;
  return (
    <div style={cs.outdatedWrap}>
      <span style={cs.outdatedTitle}>{t("smartDiff.outsidePatchTitle", { count: findings.length })}</span>
      <FindingComments findings={findings} api={api} style={fs.outsideList} label={t("smartDiff.outsidePatchTitle", { count: findings.length })} />
    </div>
  );
}
