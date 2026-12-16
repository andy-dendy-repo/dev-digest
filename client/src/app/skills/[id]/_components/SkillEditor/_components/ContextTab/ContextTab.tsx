/* ContextTab — project documents this skill brings along: any agent using the
   skill inherits them. Shows the attached list (shared ContextAttachments) and,
   read-only, how the prompt section will list them. */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import type { Skill } from "@devdigest/shared";
import { ContextAttachments } from "@/components/context-attachments";
import { useContextAttachments } from "@/lib/hooks/project-context";
import { serializeAs } from "@/lib/project-context";
import { s } from "./styles";

export function ContextTab({ skill }: { skill: Skill }) {
  const t = useTranslations("context");
  // Same query key as ContextAttachments, so this reads the optimistic list without a second request.
  const attachments = useContextAttachments("skill", skill.id);
  const header = (
    <div style={s.title}>
      <h2 style={s.h2}>{t("skill.title")}</h2>
      <span style={s.note}>{t("skill.inheritNote")}</span>
      {skill.agent_count != null && <span style={s.note}>{t("skill.usedBy", { count: skill.agent_count })}</span>}
    </div>
  );
  return (
    <>
      <ContextAttachments kind="skill" ownerId={skill.id} header={header} />
      <div style={s.serialize}>
        <div style={s.serializeLabel}>{t("skill.serializesAs")}</div>
        <pre className="mono" style={s.pre} aria-label={t("skill.serializesAs")}>
          {serializeAs(attachments.data?.paths ?? [])}
        </pre>
      </div>
    </>
  );
}
