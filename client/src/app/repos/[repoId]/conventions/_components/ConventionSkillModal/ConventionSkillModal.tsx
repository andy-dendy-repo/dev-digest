/* ConventionSkillModal — "Create skill from conventions". The server builds a
   draft from the ACCEPTED conventions; name, description, type, enabled and the
   body are all editable here. Cancel stores nothing. Saved as type/source from
   the form (default convention) + source `extracted`. */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Button, FormField, Icon, Modal, SelectInput, TextInput, Toggle } from "@devdigest/ui";
import type { ConventionSkillDraft, Skill, SkillType } from "@devdigest/shared";
import { MarkdownEditor } from "@/components/skills/MarkdownEditor";
import { useConventionSkillDraft, useCreateConventionSkill } from "@/lib/hooks/conventions";
import { ApiError } from "@/lib/api";
import { SKILL_TYPES } from "@/lib/skills";
import { s } from "./styles";

const WIDTH = 860;

export function ConventionSkillModal({
  repoId,
  repoName,
  onClose,
  onCreated,
}: {
  repoId: string;
  repoName: string;
  onClose: () => void;
  onCreated: (skill: Skill) => void;
}) {
  const t = useTranslations("conventions");
  const draft = useConventionSkillDraft(repoId, true);

  if (!draft.data) {
    return (
      <Modal width={WIDTH} title={t("skillModal.title")} onClose={onClose}>
        <div role={draft.isError ? "alert" : "status"} style={draft.isError ? s.error : s.loading}>
          {draft.isError
            ? draft.error instanceof ApiError
              ? draft.error.message
              : String(draft.error)
            : t("skillModal.loading")}
        </div>
      </Modal>
    );
  }
  // Keyed by the draft so a new draft starts a fresh form (no state syncing in effects).
  return (
    <DraftForm
      key={draft.data.convention_ids.join(",")}
      repoId={repoId}
      repoName={repoName}
      draft={draft.data}
      onClose={onClose}
      onCreated={onCreated}
    />
  );
}

function DraftForm({
  repoId,
  repoName,
  draft,
  onClose,
  onCreated,
}: {
  repoId: string;
  repoName: string;
  draft: ConventionSkillDraft;
  onClose: () => void;
  onCreated: (skill: Skill) => void;
}) {
  const t = useTranslations("conventions");
  const tSkills = useTranslations("skills");
  const create = useCreateConventionSkill(repoId);
  const [name, setName] = React.useState(draft.name);
  const [description, setDescription] = React.useState(draft.description);
  const [type, setType] = React.useState<SkillType>(draft.type);
  const [enabled, setEnabled] = React.useState(true);
  const [body, setBody] = React.useState(draft.body);
  const canSubmit = !!name.trim() && !!description.trim() && !!body.trim() && !create.isPending;

  const submit = () =>
    create.mutate(
      {
        name: name.trim(),
        description: description.trim(),
        type,
        body,
        enabled,
        convention_ids: draft.convention_ids,
      },
      { onSuccess: onCreated },
    );

  return (
    <Modal
      width={WIDTH}
      title={t("skillModal.title")}
      subtitle={name.trim() || draft.name}
      onClose={onClose}
      footer={
        <div style={s.footer}>
          <span style={s.footerNote}>
            <Icon.GitCommit size={13} />
            {t("skillModal.footer")}
          </span>
          <Button kind="secondary" onClick={onClose}>
            {t("skillModal.cancel")}
          </Button>
          <Button kind="primary" icon="Sparkles" onClick={submit} disabled={!canSubmit}>
            {create.isPending ? t("skillModal.creating") : t("skillModal.submit")}
          </Button>
        </div>
      }
    >
      <div style={s.body}>
        <div style={s.banner}>
          <Icon.Wrench size={14} />
          <span>
            {t.rich("skillModal.merged", {
              count: draft.convention_ids.length,
              repo: repoName,
              b: (chunks) => <b>{chunks}</b>,
              hl: (chunks) => <span style={s.repo}>{chunks}</span>,
            })}
          </span>
        </div>

        <FormField label={tSkills("config.name")} hint={tSkills("config.nameHint")} required>
          <TextInput value={name} onChange={setName} mono aria-label={tSkills("config.name")} />
        </FormField>
        <FormField label={tSkills("config.description")} hint={tSkills("config.descriptionHint")}>
          <TextInput value={description} onChange={setDescription} aria-label={tSkills("config.description")} />
        </FormField>
        <div style={s.row}>
          <FormField label={tSkills("config.type")}>
            <SelectInput
              value={type}
              onChange={(v) => setType(v as SkillType)}
              options={SKILL_TYPES.map((v) => ({ value: v, label: tSkills(`type.${v}`) }))}
            />
          </FormField>
          <div style={s.enabled}>
            <label style={s.enabledLabel}>
              {tSkills("config.enabled")}
              <Toggle on={enabled} onChange={setEnabled} />
            </label>
            <span>{t("skillModal.enabledHint")}</span>
          </div>
        </div>
        <FormField label={tSkills("config.body")} hint={tSkills("config.bodyHint")} required>
          <MarkdownEditor
            value={body}
            onChange={setBody}
            filename={`${name.trim() || "skill"}.md`}
            label={tSkills("config.body")}
            dirty
          />
        </FormField>
        {create.isError && (
          <div role="alert" style={s.error}>
            {create.error instanceof ApiError ? create.error.message : String(create.error)}
          </div>
        )}
      </div>
    </Modal>
  );
}
