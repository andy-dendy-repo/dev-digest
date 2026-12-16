/* DocumentList — the page's left pane: one selectable row per project document
   (name, folder, type pill, tokens), in the order the server returns. */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import type { ProjectContextDocument } from "@devdigest/shared";
import { ContextTypePill } from "@/components/context-type-pill";
import { splitPath } from "@/lib/project-context";
import { s } from "./styles";

export function DocumentList({
  documents,
  selected,
  onSelect,
}: {
  documents: readonly ProjectContextDocument[];
  selected: string | null;
  onSelect: (path: string) => void;
}) {
  const t = useTranslations("context");
  return (
    <ul style={s.list} aria-label={t("page.listLabel")}>
      {documents.map((d) => {
        const { name, dir } = splitPath(d.path);
        const isSelected = d.path === selected;
        return (
          <li key={d.path}>
            <button
              type="button"
              aria-pressed={isSelected}
              aria-label={d.path}
              onClick={() => onSelect(d.path)}
              style={s.item(isSelected)}
            >
              <span style={s.file}>
                <span className="mono" style={s.name}>
                  {name}
                </span>
                {dir && (
                  <span className="mono" style={s.dir}>
                    {dir}
                  </span>
                )}
              </span>
              <ContextTypePill type={d.type} />
              <span style={s.tokens}>
                {d.tokens != null ? t("page.tokens", { count: d.tokens }) : t("page.noTokens")}
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
