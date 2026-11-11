"use client";

import { IdCard } from "lucide-react";
import dayjs from "~/lib/dayjs";
import { trpc } from "~/clients/trpc";
import { AgentProfileSectionSkeleton } from "./agent-profile-section.skeleton";

interface AgentProfileSectionProps {
  conversationId: string;
  name: string;
}

// What this agent owns and knows, as its other agents see it when they pick
// who to ask. Written from its instructions, memory and recent work, and
// kept in HydraDB.
export function AgentProfileSection({
  conversationId,
  name,
}: AgentProfileSectionProps) {
  const {
    data: profile,
    isLoading,
    error,
    refetch,
  } = trpc.trustclaw.getAgentProfile.useQuery({ conversationId });

  if (isLoading) return <AgentProfileSectionSkeleton />;
  // Null: memory isn't set up, so there are no profiles to show.
  if (!error && !profile) return null;

  return (
    <section className="border-border flex items-start gap-3 rounded-xl border p-3">
      <IdCard className="text-primary mt-0.5 size-4 shrink-0" />
      <div className="min-w-0 flex-1 space-y-1 text-sm">
        <p className="font-medium">Profile</p>
        {error || !profile ? (
          <p className="text-muted-foreground">
            Couldn&apos;t load the profile.{" "}
            <button
              type="button"
              onClick={() => void refetch()}
              className="text-primary hover:underline"
            >
              Try again
            </button>
          </p>
        ) : (
          <>
            {profile.text ? (
              <p className="break-words">{profile.text}</p>
            ) : (
              <p className="text-muted-foreground">
                {profile.state === "unavailable"
                  ? "Memory didn't answer, so the profile can't be shown right now."
                  : profile.state === "writing"
                    ? `${name}'s profile is being written. It shows up here in a few minutes.`
                    : `No profile yet. One is written from ${name}'s instructions, memory and work after it next runs.`}
              </p>
            )}
            <p className="text-muted-foreground text-xs">
              {profile.refreshedAt
                ? `Updated ${dayjs(profile.refreshedAt).fromNow()}. `
                : ""}
              Other agents read this to decide who to ask or hand work to.
            </p>
          </>
        )}
      </div>
    </section>
  );
}
