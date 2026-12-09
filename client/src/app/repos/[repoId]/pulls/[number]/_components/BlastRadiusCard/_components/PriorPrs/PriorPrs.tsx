/* PriorPrs — merged PRs that touched the same files; fetched only once the block is opened. */
"use client";

import React from "react";
import { useFormatter, useTranslations } from "next-intl";
import { Badge, Button, Icon, Skeleton } from "@devdigest/ui";
import { usePrHistory } from "@/lib/hooks/blast";
import { githubPrUrl } from "@/lib/github-urls";
import { historyReasonKey } from "../../helpers";
import { s } from "./styles";

interface PriorPrsProps {
  prId: string;
  repoFullName: string | null;
}

export function PriorPrs({ prId, repoFullName }: PriorPrsProps) {
  const t = useTranslations("blast");
  const format = useFormatter();
  const [open, setOpen] = React.useState(false);
  const { data, isLoading, isError, refetch } = usePrHistory(prId, open);
  const Chevron = open ? Icon.ChevronDown : Icon.ChevronRight;

  return (
    <div style={s.wrap}>
      <button type="button" aria-expanded={open} onClick={() => setOpen((v) => !v)} style={s.header}>
        <Icon.History size={14} style={s.icon} aria-hidden />
        <span>{t("history.title")}</span>
        {data && data.history.length > 0 && <Badge>{data.history.length}</Badge>}
        <Chevron size={14} style={s.chevron} aria-hidden />
      </button>

      {open && isLoading && (
        <div style={s.skeletonStack} role="status" aria-label={t("history.title")}>
          <Skeleton width="60%" height={14} />
          <Skeleton width="45%" height={14} />
        </div>
      )}

      {open && isError && !data && (
        <div role="alert" style={s.errorRow}>
          <p style={s.note}>{t("history.loadFailed")}</p>
          <Button kind="secondary" size="sm" icon="RefreshCw" onClick={() => void refetch()}>
            {t("retry")}
          </Button>
        </div>
      )}

      {open && data?.unavailable_reason && <p style={s.note}>{t(historyReasonKey(data.unavailable_reason))}</p>}

      {open && data && !data.unavailable_reason && data.history.length === 0 && <p style={s.note}>{t("history.empty")}</p>}

      {open && data && data.history.length > 0 && (
        <ul style={s.list}>
          {data.history.map((p) => (
            <li key={p.pr_number} style={s.item}>
              {repoFullName ? (
                <a
                  href={githubPrUrl(repoFullName, p.pr_number)}
                  target="_blank"
                  rel="noopener noreferrer"
                  style={s.link}
                >
                  {`#${p.pr_number} ${p.title}`}
                </a>
              ) : (
                <span>{`#${p.pr_number} ${p.title}`}</span>
              )}
              <span style={s.meta}>{p.author}</span>
              <span style={s.meta}>
                {t("history.merged", { date: format.dateTime(new Date(p.merged_at), { dateStyle: "medium", timeZone: "UTC" }) })}
              </span>
              <span style={s.meta}>{t("history.filesOverlap", { count: p.files_overlap.length })}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
