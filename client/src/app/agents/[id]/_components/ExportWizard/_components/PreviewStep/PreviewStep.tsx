"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { ErrorState, Icon, Skeleton } from "@devdigest/ui";
import type { CiFile } from "@devdigest/shared";
import { ApiError } from "@/lib/api";
import { FileViewer } from "./FileViewer";
import { s } from "./styles";

/** Step 2: the generated files; editable ones can be changed before install. */
export function PreviewStep({
  files,
  pending,
  error,
  selectedPath,
  edits,
  onSelect,
  onEdit,
  onReset,
  onRetry,
}: {
  files: readonly CiFile[] | null;
  pending: boolean;
  error: Error | null;
  selectedPath: string | null;
  edits: Readonly<Record<string, string>>;
  onSelect: (path: string) => void;
  onEdit: (file: CiFile, value: string) => void;
  onReset: (path: string) => void;
  onRetry: () => void;
}) {
  const t = useTranslations("ci");
  if (error) {
    return (
      <ErrorState
        title={t("wizard.preview.errorTitle")}
        body={error instanceof ApiError ? error.message : t("wizard.preview.errorBody")}
        onRetry={onRetry}
      />
    );
  }
  if (pending || !files) {
    return (
      <div style={s.wrap} aria-busy="true" aria-label={t("wizard.preview.generating")}>
        <div style={s.loading}>
          <Skeleton height={20} width={220} />
          <Skeleton height={300} />
        </div>
      </div>
    );
  }
  const selected = files.find((f) => f.path === selectedPath) ?? files[0];
  return (
    <div style={s.wrap}>
      <div style={s.panes}>
        <div style={s.list}>
          <div style={s.listTitle}>{t("wizard.preview.filesToCreate")}</div>
          {files.map((f) => (
            <button
              key={f.path}
              type="button"
              className="mono"
              style={s.fileBtn(f.path === selected?.path)}
              aria-pressed={f.path === selected?.path}
              onClick={() => onSelect(f.path)}
            >
              <Icon.FileText size={14} />
              {f.path}
            </button>
          ))}
        </div>
        {selected && <FileViewer file={selected} edits={edits} onEdit={onEdit} onReset={onReset} />}
      </div>
    </div>
  );
}
