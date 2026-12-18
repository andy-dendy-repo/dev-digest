/* CiVerdict — badge for the outcome of a CI run (passed · changes requested · failed). */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Badge } from "@devdigest/ui";
import type { CiVerdict as CiVerdictValue } from "@devdigest/shared";

const VERDICT_COLOR: Record<CiVerdictValue, string> = {
  passed: "var(--ok)",
  changes_requested: "var(--warn)",
  failed: "var(--crit)",
};

/** Renders "—" when the run has no verdict (rows recorded before verdicts existed). */
export function CiVerdict({ verdict }: { verdict: CiVerdictValue | null | undefined }) {
  const t = useTranslations("ci");
  if (!verdict) return <span style={{ color: "var(--text-muted)" }}>{t("runs.none")}</span>;
  return (
    <Badge dot color={VERDICT_COLOR[verdict]} bg="transparent">
      {t(`verdict.${verdict}`)}
    </Badge>
  );
}
