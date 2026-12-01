/* IntentStrip — one-line intent on top of the findings tab; details live on Overview. */
"use client";

import React from "react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { Badge } from "@devdigest/ui";
import { withSearchParam } from "@/lib/search-params";
import { usePrIntent } from "@/lib/hooks/intent";
import { usePrContext } from "../pr-context";
import { CONFIDENCE_COLOR } from "../intent-confidence";
import { s } from "./styles";

export function IntentStrip() {
  const t = useTranslations("prReview");
  const { prId } = usePrContext();
  const { data } = usePrIntent(prId);
  const pathname = usePathname();
  const search = useSearchParams();
  if (data?.status !== "ready" && data?.status !== "stale") return null;
  const c = CONFIDENCE_COLOR[data.intent.confidence];
  return (
    <div style={s.strip}>
      <span style={s.label}>{t("intent.strip.label")}</span>
      <span style={s.text}>{data.intent.intent}</span>
      <Badge color={c.color} bg={c.bg}>
        {t(`intent.confidence.${data.intent.confidence}`)}
      </Badge>
      <Link replace href={withSearchParam(pathname ?? "", search, "tab", "overview")} style={s.link}>
        {t("intent.strip.details")}
      </Link>
    </div>
  );
}
