import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { auth } from "~/server/auth";
import {
  canUseAssistantBrief,
  canUseAssistantDrafts,
  canUseAssistantSends,
} from "~/server/assistant/access";
import { AssistantPageClient } from "./_components/assistant-page-client";

export default async function AssistantPage() {
  const session = await auth.api
    .getSession({ headers: await headers() })
    .catch(() => null);
  if (!canUseAssistantBrief(session?.user ?? null)) notFound();

  return (
    <AssistantPageClient
      draftsEnabled={canUseAssistantDrafts(session?.user ?? null)}
      sendsEnabled={canUseAssistantSends(session?.user ?? null)}
    />
  );
}
