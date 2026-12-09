/* DegradedNotice — why the blast map may be incomplete, with a Resync that rebuilds the index. */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Badge, Button } from "@devdigest/ui";
import type { DegradedReason } from "@devdigest/shared";
import { useResyncRepoIntel } from "@/lib/hooks/repo-intel";
import { DEGRADED_REASON_KEY } from "../../constants";
import { s } from "./styles";

interface DegradedNoticeProps {
  repoId: string;
  reason: DegradedReason | null;
  onRefresh: () => void;
}

export function DegradedNotice({ repoId, reason, onRefresh }: DegradedNoticeProps) {
  const t = useTranslations("blast");
  const resync = useResyncRepoIntel(repoId);
  const [started, setStarted] = React.useState(false);

  return (
    <div style={s.banner}>
      <Badge icon="AlertTriangle" color="var(--warn)" bg="transparent">
        {t("degraded.badge")}
      </Badge>
      <span style={s.reason}>{reason ? t(DEGRADED_REASON_KEY[reason]) : null}</span>
      {started ? (
        <>
          <span>{t("degraded.resyncStarted")}</span>
          <Button kind="secondary" size="sm" icon="RefreshCw" onClick={onRefresh}>
            {t("degraded.refresh")}
          </Button>
        </>
      ) : (
        <Button
          kind="secondary"
          size="sm"
          icon="RefreshCw"
          loading={resync.isPending}
          disabled={resync.isPending}
          onClick={() => resync.mutate(undefined, { onSuccess: () => setStarted(true) })}
        >
          {t("degraded.resync")}
        </Button>
      )}
    </div>
  );
}
