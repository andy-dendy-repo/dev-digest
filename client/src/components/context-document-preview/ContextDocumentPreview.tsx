/* ContextDocumentPreview — a project document rendered as markdown, view-only.
   The text is repository content (untrusted), so it goes through the safe Markdown. */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Markdown, Skeleton } from "@devdigest/ui";
import { useContextDocument } from "@/lib/hooks/project-context";

export function ContextDocumentPreview({ repoId, path }: { repoId: string; path: string }) {
  const t = useTranslations("context");
  const doc = useContextDocument(repoId, path);

  if (doc.isLoading) return <Skeleton height={200} />;
  if (doc.isError || !doc.data) {
    return (
      <p role="status" style={{ fontSize: 13, color: "var(--text-muted)" }}>
        {t("preview.unavailable")}
      </p>
    );
  }
  return <Markdown>{doc.data.content}</Markdown>;
}
