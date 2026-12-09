/* ViewToggle — segmented Tree | Graph switch. */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Chip } from "@devdigest/ui";
import { s } from "./styles";

export type BlastView = "tree" | "graph";

export function ViewToggle({ value, onChange }: { value: BlastView; onChange: (view: BlastView) => void }) {
  const t = useTranslations("blast");
  return (
    <div role="group" aria-label={t("view.label")} style={s.toggle}>
      <Chip active={value === "tree"} onClick={() => onChange("tree")}>
        {t("view.tree")}
      </Chip>
      <Chip active={value === "graph"} onClick={() => onChange("graph")}>
        {t("view.graph")}
      </Chip>
    </div>
  );
}
