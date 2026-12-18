"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Badge, Button, Textarea } from "@devdigest/ui";
import type { CiFile } from "@devdigest/shared";
import { MEMORY_PATH } from "../../constants";
import { contentsOf, isEditableFile, isEdited, sizeKb } from "../../helpers";
import { s } from "./styles";

const EDITOR_ROWS = 16;

/** The selected file: an editor for editable files, plain text for read-only ones, a size note for the runner. */
export function FileViewer({
  file,
  edits,
  onEdit,
  onReset,
}: {
  file: CiFile;
  edits: Readonly<Record<string, string>>;
  onEdit: (file: CiFile, value: string) => void;
  onReset: (path: string) => void;
}) {
  const t = useTranslations("ci");
  const editable = isEditableFile(file);
  const edited = isEdited(file, edits);
  return (
    <div style={s.viewer}>
      <div style={s.viewerHead}>
        <span className="mono">{file.path}</span>
        <div style={s.viewerActions}>
          {edited && (
            <Button kind="ghost" size="sm" icon="History" onClick={() => onReset(file.path)}>
              {t("wizard.preview.reset")}
            </Button>
          )}
          {file.bundled ? (
            <Badge mono>{t("wizard.preview.bundled", { kb: sizeKb(file) })}</Badge>
          ) : editable ? (
            <Badge icon="Edit">{edited ? t("wizard.preview.edited") : t("wizard.preview.editable")}</Badge>
          ) : (
            <Badge>{t("wizard.preview.readOnly")}</Badge>
          )}
        </div>
      </div>
      <div style={s.viewerBody}>
        {file.path === MEMORY_PATH && <p style={s.note}>{t("wizard.preview.memoryNote")}</p>}
        {file.bundled ? (
          <p style={s.note}>{t("wizard.preview.bundledBody")}</p>
        ) : editable ? (
          <label>
            <span style={s.srOnly}>{t("wizard.preview.fileLabel", { path: file.path })}</span>
            <Textarea value={contentsOf(file, edits)} onChange={(v) => onEdit(file, v)} rows={EDITOR_ROWS} mono wrap="off" />
          </label>
        ) : (
          <pre className="mono" style={s.pre}>
            {file.contents}
          </pre>
        )}
      </div>
    </div>
  );
}
