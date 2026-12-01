"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Badge, MonoLink, SectionLabel } from "@devdigest/ui";
import type { IntentSource, MissingContext } from "@devdigest/shared";
import { sourceHref } from "./helpers";
import { SOURCE_KIND_KEY, SOURCE_STATUS_KEY } from "./constants";
import { s } from "./styles";

const STATUS_COLOR: Record<IntentSource["status"], { color: string; bg: string }> = {
  used: { color: "var(--ok)", bg: "var(--ok-bg)" },
  truncated: { color: "var(--warn)", bg: "var(--warn-bg)" },
  unavailable: { color: "var(--text-muted)", bg: "var(--bg-hover)" },
};

export function IntentSources({
  sources,
  missing,
  repoFullName,
  headSha,
}: {
  sources: IntentSource[];
  missing: MissingContext[];
  repoFullName: string | null;
  headSha: string | null;
}) {
  const t = useTranslations("prReview");
  return (
    <>
      {sources.length > 0 && (
        <div style={s.block} role="group" aria-label={t("intent.sources")}>
          <SectionLabel icon="FileText">{t("intent.sources")}</SectionLabel>
          <ul style={s.list}>
            {sources.map((src) => {
              const href = sourceHref(src, repoFullName, headSha);
              const label = src.title ?? src.ref;
              const c = STATUS_COLOR[src.status];
              return (
                <li key={src.id} style={s.sourceRow}>
                  <span style={s.sourceKind}>{t(SOURCE_KIND_KEY[src.kind])}</span>
                  {href ? <MonoLink href={href}>{label}</MonoLink> : <span className="mono">{label}</span>}
                  <Badge color={c.color} bg={c.bg}>
                    {t(SOURCE_STATUS_KEY[src.status])}
                  </Badge>
                  {src.status === "unavailable" && src.reason && <span style={s.muted}>{src.reason}</span>}
                </li>
              );
            })}
          </ul>
        </div>
      )}
      {missing.length > 0 && (
        <div style={s.block} role="group" aria-label={t("intent.missing")}>
          <SectionLabel icon="AlertTriangle">{t("intent.missing")}</SectionLabel>
          <ul style={s.list}>
            {missing.map((m) => (
              <li key={`${m.ref}|${m.reason}`} style={s.missingRow}>
                {t("intent.missingItem", { ref: m.ref, reason: m.reason })}
              </li>
            ))}
          </ul>
        </div>
      )}
    </>
  );
}
