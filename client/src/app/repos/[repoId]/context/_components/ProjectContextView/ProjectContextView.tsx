/* Project Context view — /repos/:repoId/context. A view-only browser for the
   repository's markdown documents (specs / docs / insights): the list on the
   left, a rendered preview and "Used by N agents" on the right. The listing is
   rescanned by the server on every request, so Refresh just refetches it. */
"use client";

import React from "react";
import { useFormatter, useNow, useTranslations } from "next-intl";
import { Button, EmptyState, ErrorState, Skeleton } from "@devdigest/ui";
import { AppShell } from "@/components/app-shell";
import { ContextDocumentPreview } from "@/components/context-document-preview";
import { ContextTypePill } from "@/components/context-type-pill";
import { PageContainer } from "@/components/page-shell";
import { RepoNotFound } from "@/components/repo-not-found";
import { useContextListing } from "@/lib/hooks/project-context";
import { clampNow } from "@/lib/relative-time";
import { useRepoNotFound } from "@/lib/repo-context";
import { DocumentList } from "./_components/DocumentList";
import { s } from "./styles";

const SKELETON_ROWS = 6;
/** Listing cap of the server (`CONTEXT_LISTING_CAP`), shown in the cap notice. */
const LISTING_CAP = 1000;

export function ProjectContextView({ repoId }: { repoId: string }) {
  const t = useTranslations("context");
  const format = useFormatter();
  // Explicit `now` (refreshed each minute) keeps "last 5 minutes ago" stable across renders.
  const now = useNow({ updateInterval: 60_000 });
  const repoNotFound = useRepoNotFound(repoId);
  const listing = useContextListing(repoId);
  const [selectedPath, setSelectedPath] = React.useState<string | null>(null);
  const crumb = [{ label: t("page.crumb") }];

  if (repoNotFound) {
    return (
      <AppShell crumb={crumb}>
        <RepoNotFound />
      </AppShell>
    );
  }

  const data = listing.data;
  const documents = data?.documents ?? [];
  // The first document is selected until the user picks one (derived, not stored).
  const selected = documents.find((d) => d.path === selectedPath) ?? documents[0] ?? null;
  const roots = data?.roots.join(", ") ?? "";

  let body: React.ReactNode;
  if (listing.isLoading) {
    body = (
      <div style={s.panes} aria-busy="true">
        <div style={s.stack}>
          {Array.from({ length: SKELETON_ROWS }, (_, i) => (
            <Skeleton key={i} height={40} />
          ))}
        </div>
        <Skeleton height={240} />
      </div>
    );
  } else if (listing.isError || !data) {
    body = <ErrorState body={t("page.loadError")} onRetry={() => void listing.refetch()} />;
  } else if (data.cloning) {
    body = (
      <EmptyState icon="FileText" title={t("page.cloning.title")} body={t("page.cloning.body")} />
    );
  } else if (documents.length === 0) {
    body = <EmptyState icon="FileText" title={t("page.empty.title")} body={t("page.empty.body", { roots })} />;
  } else {
    body = (
      <>
        {data.truncated && (
          <p role="status" style={s.notice}>
            {t("page.capNotice", { count: LISTING_CAP })}
          </p>
        )}
        <div style={s.panes}>
          <div style={s.pane}>
            <DocumentList documents={documents} selected={selected?.path ?? null} onSelect={setSelectedPath} />
          </div>
          <div style={s.pane}>
            {selected ? (
              <>
                <div style={s.previewHead}>
                  <span className="mono" style={s.previewPath}>
                    {selected.path}
                  </span>
                  <ContextTypePill type={selected.type} />
                  <span style={s.usedBy}>{t("page.usedBy", { count: selected.used_by_agents })}</span>
                </div>
                <ContextDocumentPreview key={selected.path} repoId={repoId} path={selected.path} />
              </>
            ) : (
              <p style={s.hint}>{t("page.selectHint")}</p>
            )}
          </div>
        </div>
        <p style={s.footer}>
          {t("page.footer", {
            files: data.files_total,
            tokens: data.tokens_total,
            when: format.relativeTime(new Date(data.scanned_at), clampNow(data.scanned_at, now)),
          })}
        </p>
      </>
    );
  }

  return (
    <AppShell crumb={crumb}>
      <PageContainer
        title={t("page.title")}
        subtitle={data ? t("page.roots", { roots }) : null}
        actions={
          <Button icon="RefreshCw" onClick={() => void listing.refetch()} loading={listing.isFetching} disabled={listing.isFetching}>
            {listing.isFetching ? t("page.refreshing") : t("page.refresh")}
          </Button>
        }
      >
        {body}
      </PageContainer>
    </AppShell>
  );
}
