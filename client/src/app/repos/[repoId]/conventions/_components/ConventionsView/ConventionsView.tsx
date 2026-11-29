/* Conventions view — /repos/:repoId/conventions. Run an extraction (one model
   call over code-picked files), review the grounded candidates (accept / reject
   / edit), then turn the accepted ones into a skill through the modal. */
"use client";

import React from "react";
import Link from "next/link";
import { useFormatter, useNow, useTranslations } from "next-intl";
import { Button, EmptyState, ErrorState, Skeleton } from "@devdigest/ui";
import type { Skill } from "@devdigest/shared";
import { AppShell } from "@/components/app-shell";
import { PageContainer } from "@/components/page-shell";
import { RepoNotFound } from "@/components/repo-not-found";
import {
  useBulkConventionStatus,
  useConventions,
  useExtractConventions,
  useUpdateConvention,
} from "@/lib/hooks/conventions";
import { useActiveRepo, useRepoNotFound } from "@/lib/repo-context";
import { ApiError } from "@/lib/api";
import { acceptedIds, evidenceUrl } from "../../helpers";
import { ConventionCard } from "../ConventionCard";
import { ConventionSkillModal } from "../ConventionSkillModal";
import { s } from "./styles";

const SKELETON_CARDS = 3;

/** `now`, but never before `iso`: a scan that ended after the last tick still reads "now", not "in 40 seconds". */
function latest(now: Date, iso: string): Date {
  const t = Date.parse(iso);
  return t > now.getTime() ? new Date(t) : now;
}


export function ConventionsView({ repoId }: { repoId: string }) {
  const t = useTranslations("conventions");
  const format = useFormatter();
  // Explicit `now` (refreshed each minute) keeps "last scan 5 minutes ago" stable across renders.
  const now = useNow({ updateInterval: 60_000 });
  const { activeRepo, repos } = useActiveRepo();
  const repoNotFound = useRepoNotFound(repoId);
  const repo = repos.find((r) => r.id === repoId) ?? (activeRepo?.id === repoId ? activeRepo : undefined);
  const repoName = repo?.name ?? t("page.repoFallback");

  const list = useConventions(repoId);
  const extract = useExtractConventions(repoId);
  const update = useUpdateConvention(repoId);
  const bulk = useBulkConventionStatus(repoId);
  const [modalOpen, setModalOpen] = React.useState(false);
  const [created, setCreated] = React.useState<Skill | null>(null);

  const candidates = list.data?.candidates ?? [];
  const accepted = acceptedIds(candidates);
  const hasRun = candidates.length > 0 || !!list.data?.last_scan_at;
  const crumb = [{ label: t("page.crumbLab") }, { label: t("page.crumbConventions") }];

  if (repoNotFound) {
    return (
      <AppShell crumb={crumb}>
        <RepoNotFound />
      </AppShell>
    );
  }

  const run = () => {
    setCreated(null);
    extract.mutate();
  };
  const lastScan = list.data?.last_scan_at;
  const subtitle = list.data
    ? hasRun
      ? [
          t("page.candidateCount", { count: candidates.length }),
          lastScan ? t("page.lastScan", { when: format.relativeTime(new Date(lastScan), latest(now, lastScan)) }) : null,
        ]
          .filter(Boolean)
          .join(" · ")
      : t("page.subtitle")
    : null;

  return (
    <AppShell crumb={crumb}>
      <PageContainer
        title={
          <>
            {t("page.headingPrefix")}
            <span className="mono" style={s.repoName}>
              {repoName}
            </span>
          </>
        }
        subtitle={subtitle}
        actions={
          hasRun && (
            <Button icon="RefreshCw" onClick={run} loading={extract.isPending} disabled={extract.isPending}>
              {extract.isPending ? t("page.scanning") : t("page.rescan")}
            </Button>
          )
        }
      >
        {extract.isPending && (
          <div role="status" style={s.notice}>
            {t("page.scanningHint")}
          </div>
        )}
        {extract.isError && (
          <div role="alert" style={s.alert}>
            <strong>{t("page.extractionFailed")}</strong>
            <span>{extract.error instanceof ApiError ? extract.error.message : String(extract.error)}</span>
          </div>
        )}
        {extract.isSuccess && !extract.isPending && (
          <div role="status" style={s.notice}>
            {t("page.scanResult", { files: extract.data.sampled_files, dropped: extract.data.dropped })}
          </div>
        )}
        {created && (
          <div role="status" style={s.success}>
            <Link href={`/skills/${created.id}`} style={s.successLink}>
              {t("skillModal.created", { name: created.name })}
            </Link>
          </div>
        )}

        {list.isLoading ? (
          <div style={s.list}>
            {Array.from({ length: SKELETON_CARDS }, (_, i) => (
              <Skeleton key={i} height={180} />
            ))}
          </div>
        ) : list.isError ? (
          <ErrorState body={t("page.loadError")} onRetry={() => void list.refetch()} />
        ) : candidates.length === 0 ? (
          !extract.isPending && (
            <EmptyState
              icon="ListChecks"
              title={t("page.empty.title")}
              body={t("page.empty.body")}
              cta={t("page.empty.cta")}
              onCta={run}
              ctaLoading={extract.isPending}
            />
          )
        ) : (
          <>
            <div style={s.toolbar}>
              <Button
                icon="X"
                onClick={() => bulk.mutate({ ids: accepted, status: "pending" })}
                disabled={accepted.length === 0 || bulk.isPending}
              >
                {t("page.deselectAll")}
              </Button>
              <span style={s.count}>{t("page.acceptedCount", { accepted: accepted.length, total: candidates.length })}</span>
              <span style={s.spacer} />
              <Button
                kind="primary"
                icon="Sparkles"
                onClick={() => setModalOpen(true)}
                disabled={accepted.length === 0}
                title={accepted.length === 0 ? t("page.createSkillHint") : undefined}
              >
                {t("page.createSkill")}
              </Button>
            </div>
            <div style={s.list}>
              {candidates.map((c) => (
                <ConventionCard
                  key={c.id}
                  candidate={c}
                  evidenceHref={evidenceUrl(c, repo)}
                  onStatus={(status) => update.mutate({ id: c.id, status })}
                  onRule={(rule) => update.mutate({ id: c.id, rule })}
                />
              ))}
            </div>
          </>
        )}
      </PageContainer>

      {modalOpen && (
        <ConventionSkillModal
          repoId={repoId}
          repoName={repoName}
          onClose={() => setModalOpen(false)}
          onCreated={(skill) => {
            setModalOpen(false);
            setCreated(skill);
          }}
        />
      )}
    </AppShell>
  );
}
