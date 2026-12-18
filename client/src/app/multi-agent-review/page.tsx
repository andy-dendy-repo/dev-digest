import React from "react";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { MultiAgentReviewView } from "./_components/MultiAgentReviewView";

/* Route: /multi-agent-review — recent multi-agent runs, or the Configure run form.
   Thin server entry; the view reads ?configure / ?pr / ?agents, hence the Suspense. */

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("runs");
  return { title: t("page.title") };
}

export default function MultiAgentReviewPage() {
  return (
    <React.Suspense fallback={null}>
      <MultiAgentReviewView />
    </React.Suspense>
  );
}
