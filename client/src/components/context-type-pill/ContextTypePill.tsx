/* ContextTypePill — the coloured folder-kind chip of a project document (specs / docs / insights). */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Badge } from "@devdigest/ui";
import type { ProjectContextDocType } from "@devdigest/shared";

const TYPE_COLORS = {
  specs: { c: "var(--accent-text)", bg: "var(--accent-bg)" },
  docs: { c: "var(--ok)", bg: "var(--ok-bg)" },
  insights: { c: "var(--warn)", bg: "var(--warn-bg)" },
} as const satisfies Record<ProjectContextDocType, { c: string; bg: string }>;

export function ContextTypePill({ type }: { type: ProjectContextDocType }) {
  const t = useTranslations("context");
  const { c, bg } = TYPE_COLORS[type];
  return (
    <Badge color={c} bg={bg}>
      {t(`type.${type}`)}
    </Badge>
  );
}
