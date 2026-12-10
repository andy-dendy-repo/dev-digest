/* IntentCard — what this PR is for (M3): intent, scope, confidence, provenance. */
"use client";

import React, { type ReactNode } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { Button, SectionLabel, Skeleton } from "@devdigest/ui";
import type { IntentFailureReason } from "@devdigest/shared";
import { usePrIntent, useRederiveIntent } from "@/lib/hooks/intent";
import { SETTINGS_HREF } from "@/lib/routes";
import { usePrContext } from "../pr-context";
import { ReadyBody } from "./ReadyBody";
import { FAILURE_MESSAGE_KEY } from "./constants";
import { intentViewState } from "./helpers";
import { s } from "./styles";

function FailureMessage({ reason }: { reason: IntentFailureReason }) {
  const t = useTranslations("prReview");
  if (reason === "no_provider_key") {
    return (
      <p style={s.error} role="alert">
        {t.rich(FAILURE_MESSAGE_KEY.no_provider_key, {
          settings: (chunks) => (
            <Link href={SETTINGS_HREF} style={s.link}>
              {chunks}
            </Link>
          ),
        })}
      </p>
    );
  }
  return (
    <p style={s.error} role="alert">
      {t(FAILURE_MESSAGE_KEY[reason])}
    </p>
  );
}

export function IntentCard({
  prBody,
  footer,
  flush,
}: {
  prBody: string | null | undefined;
  /** Extra content under a divider inside the card, in every state (the brief's Risk areas). */
  footer?: ReactNode;
  /** Sits in a grid row that supplies the spacing: no bottom margin. */
  flush?: boolean;
}) {
  const t = useTranslations("prReview");
  const { prId } = usePrContext();
  const { data, isError, refetch } = usePrIntent(prId);
  const rederive = useRederiveIntent();
  const view = intentViewState(data);
  // A failed first load has no data; a failed background poll keeps showing the last response.
  const loadFailed = isError && !data;
  const busy = rederive.isPending || view.state === "deriving";

  const rederiveButton = (
    <Button kind="secondary" size="sm" icon="RefreshCw" loading={busy} disabled={busy} onClick={() => rederive.mutate(prId)}>
      {t("intent.rederive")}
    </Button>
  );

  return (
    <section style={flush ? s.cardFlush : s.card} aria-label={t("intent.title")}>
      <SectionLabel icon="Target" right={view.state === "ready" ? rederiveButton : undefined}>
        {t("intent.title")}
      </SectionLabel>

      {loadFailed && (
        <div style={s.headRow}>
          <p style={s.error} role="alert">
            {t("intent.loadFailed")}
          </p>
          <Button kind="secondary" size="sm" icon="RefreshCw" onClick={() => void refetch()}>
            {t("intent.retry")}
          </Button>
        </div>
      )}

      {!loadFailed && (view.state === "loading" || view.state === "deriving") && (
        <div style={s.skeletonStack} role="status" aria-label={t("intent.deriving")}>
          <Skeleton width="70%" height={16} />
          <Skeleton width="100%" height={12} />
          <Skeleton width="85%" height={12} />
        </div>
      )}

      {view.state === "none" && (
        <div style={s.headRow}>
          <span style={s.muted}>{t("intent.none")}</span>
          {rederiveButton}
        </div>
      )}

      {view.state === "failed" && (
        <>
          <FailureMessage reason={view.reason} />
          {rederiveButton}
        </>
      )}

      {view.state === "stale" && (
        <div style={s.banner}>
          <span>{t("intent.stale")}</span>
          {rederiveButton}
        </div>
      )}

      {(view.state === "ready" || view.state === "stale") && <ReadyBody record={view.record} prBody={prBody} />}

      {footer && <div style={s.footerSlot}>{footer}</div>}
    </section>
  );
}
