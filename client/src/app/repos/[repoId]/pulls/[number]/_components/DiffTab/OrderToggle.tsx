/* OrderToggle — Smart order (grouped by role) vs Original order (flat). */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Chip } from "@devdigest/ui";
import { s } from "./styles";

export type DiffOrder = "smart" | "original";

interface OrderToggleProps {
  value: DiffOrder;
  onChange: (order: DiffOrder) => void;
}

export function OrderToggle({ value, onChange }: OrderToggleProps) {
  const t = useTranslations("prReview");
  return (
    <div role="group" aria-label={t("smartDiff.order.label")} style={s.orderGroup}>
      <Chip active={value === "smart"} onClick={() => onChange("smart")}>
        {t("smartDiff.order.smart")}
      </Chip>
      <Chip active={value === "original"} onClick={() => onChange("original")}>
        {t("smartDiff.order.original")}
      </Chip>
    </div>
  );
}
