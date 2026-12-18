import React from "react";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { MultiAgentRunView } from "./_components/MultiAgentRunView";

/* Route: /multi-agent-review/:runId — results of one multi-agent run.
   Thin server entry; the view keeps ?view and ?trace in the URL, hence the Suspense. */

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("runs");
  return { title: t("page.title") };
}

export default async function MultiAgentRunPage({ params }: { params: Promise<{ runId: string }> }) {
  const { runId } = await params;
  return (
    <React.Suspense fallback={null}>
      <MultiAgentRunView runId={runId} />
    </React.Suspense>
  );
}
