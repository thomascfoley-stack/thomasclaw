import type { Metadata } from "next";
import { TRPCError } from "@trpc/server";
import { trpcServer, HydrateClient } from "~/clients/trpc/server";
import { ErrorBoundary } from "~/components/core/error-boundary";
import { RedirectToLogin } from "../_components/redirect-to-login";
import { TrustClawChat } from "./_components/chat/trustclaw-chat";
import { ConversationSidebar } from "./_components/conversation-sidebar";
import { OnboardingClient } from "./_components/onboarding/onboarding-client";
import { ConversationDrawer } from "./_components/conversation-drawer";
import { DashboardPanels } from "./_components/dashboard-panels";

export const metadata: Metadata = { title: "Chat" };

// NOTE: deliberately NO data prefetching for the chat tree. Streamed prefetch
// hydration raced client hydration here (server HTML rendered from data the
// client didn't have yet, or vice versa), causing React #418 and a wedged,
// frozen page. Client components fetch on mount instead - server and client
// both deterministically render loading states first. Slightly later first
// paint of data, but no hydration mismatch class at all.
export default async function Page() {
  const status = await trpcServer.api.trustclaw
    .getStatus()
    .catch((error: unknown) => {
      if (error instanceof TRPCError && error.code === "UNAUTHORIZED") {
        return null;
      }
      throw error;
    });
  // Coming here from another page of the app doesn't run the layout, and its
  // check for a session, again.
  if (!status) return <RedirectToLogin />;

  // redoOnboarding = setup was left before its last step, or the user asked to
  // re-run it from Settings; the wizard renders over the dashboard with prior
  // answers preserved, nothing deleted.
  if (!status.hasInstance || status.redoOnboarding) {
    return (
      <HydrateClient>
        <ErrorBoundary>
          <OnboardingClient
            hasExistingInstance={status.hasInstance}
            hasOnboardingState={status.hasOnboardingState}
            emptyAccount={status.emptyAccount}
          />
        </ErrorBoundary>
      </HydrateClient>
    );
  }

  // No Composio key is NOT a wall: chat and memory work without one. The navigation's notifications bell carries the ask.
  return (
    <HydrateClient>
      <div className="flex h-full min-h-0">
        {/* The chat page has no visible heading (the empty-state h2 only
            exists before the first message); screen readers still need a
            page-level h1. */}
        <h1 className="sr-only">Chat</h1>
        <ConversationDrawer />
        <DashboardPanels
          sidebar={
            <ErrorBoundary>
              <ConversationSidebar />
            </ErrorBoundary>
          }
        >
          <ErrorBoundary>
            <TrustClawChat />
          </ErrorBoundary>
        </DashboardPanels>
      </div>
    </HydrateClient>
  );
}
