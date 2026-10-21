import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { auth } from "~/server/auth";
import { canUseAssistantBrief } from "~/server/assistant/access";
import { SourcesPageClient } from "./_components/sources-page-client";

export default async function AssistantSourcesPage() {
  const session = await auth.api
    .getSession({ headers: await headers() })
    .catch(() => null);
  if (!canUseAssistantBrief(session?.user ?? null)) notFound();

  return <SourcesPageClient />;
}
