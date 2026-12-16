import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { ProjectContextView } from "./_components/ProjectContextView";

/* Route: /repos/:repoId/context (Project Context). Thin server entry — the view
   lives under _components/ProjectContextView. */

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("context");
  return { title: t("meta.title") };
}

export default async function ProjectContextPage({ params }: { params: Promise<{ repoId: string }> }) {
  const { repoId } = await params;
  return <ProjectContextView repoId={repoId} />;
}
