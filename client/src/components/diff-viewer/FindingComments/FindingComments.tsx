/* FindingComments — the finding cards under a diff line (or at the end of a file). */
"use client";

import React, { type CSSProperties } from "react";
import type { FindingRecord } from "@devdigest/shared";
import { FindingCard } from "@/components/finding-card";
import { cs } from "../comments";
import type { DiffFindingApi } from "../findings";

export function FindingComments({
  findings,
  api,
  style = cs.thread,
  label,
}: {
  findings: FindingRecord[];
  api: DiffFindingApi;
  /** Rail style; defaults to the indented thread rail under a code line. */
  style?: CSSProperties;
  /** Accessible name of the list of cards. */
  label: string;
}) {
  if (findings.length === 0) return null;
  return (
    <div role="group" aria-label={label} style={style}>
      {findings.map((f) => (
        <FindingCard
          key={f.id}
          f={f}
          defaultExpanded
          pending={api.pending}
          fileHref={api.fileHref?.(f)}
          onAction={(action) => api.onAction(f, action)}
        />
      ))}
    </div>
  );
}
