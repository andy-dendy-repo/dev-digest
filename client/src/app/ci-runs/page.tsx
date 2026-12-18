import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { CiRunsView } from "./_components/CiRunsView";

/* Route: /ci-runs (CI runs across the workspace). Thin server entry; the view lives
   under _components/CiRunsView. */

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("ci");
  return { title: t("runs.title") };
}

export default function CiRunsPage() {
  return <CiRunsView />;
}
