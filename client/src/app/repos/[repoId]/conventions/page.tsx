import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { ConventionsView } from "./_components/ConventionsView";

/* Route: /repos/:repoId/conventions (Skills Lab → Conventions). Thin server entry —
   the view lives under _components/ConventionsView. */

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("conventions");
  return { title: t("meta.title") };
}

export default async function ConventionsPage({ params }: { params: Promise<{ repoId: string }> }) {
  const { repoId } = await params;
  return <ConventionsView repoId={repoId} />;
}
