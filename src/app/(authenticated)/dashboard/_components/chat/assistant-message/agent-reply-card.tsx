"use client";

import { MessageSquare } from "lucide-react";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { trpc } from "~/clients/trpc";
import { PersonalityAvatar } from "~/app/_components/personality-avatar";
import { AgentAvatar } from "../../agents/agent-avatar";
import { trpcToastOnError } from "~/components/core/toast-notifications";
import type { AgentReplyData } from "../../tool-results/agent-reply/schema";
import { PROSE_CLASSES } from "./prose-classes";

interface AgentReplyCardProps {
  data: AgentReplyData;
  onOpenDetails: () => void;
}

// Another agent's answer, under its own name and face: what makes a group
// chat read like a room instead of one voice.
export function AgentReplyCard({ data, onOpenDetails }: AgentReplyCardProps) {
  const utils = trpc.useUtils();
  const { data: personalityData } = trpc.trustclaw.getPersonalities.useQuery();
  const { data: conversationsData } =
    trpc.trustclaw.getConversations.useQuery();
  // A named agent shows its own character; an ordinary chat falls back to
  // its personality's avatar.
  const agent = conversationsData?.conversations.find(
    (c) => c.id === data.agentId && c.isAgent,
  );
  const personality = personalityData?.personalities.find(
    (p) => p.id === data.personalityId,
  );
  const open = trpc.trustclaw.setActiveConversation.useMutation({
    onError: trpcToastOnError,
    onSuccess: () => void utils.trustclaw.getConversations.invalidate(),
  });

  return (
    <div className="border-border bg-card/60 w-full overflow-hidden rounded-2xl border">
      <div className="flex items-center justify-between gap-2 px-3 pt-2.5">
        <div className="flex min-w-0 items-center gap-2">
          {agent ? (
            <AgentAvatar
              color={agent.agentColor}
              look={agent.agentShape}
              seed={agent.id}
              size={28}
            />
          ) : (
            <span className="bg-primary/10 text-primary flex size-7 shrink-0 items-center justify-center overflow-hidden rounded-full">
              {personality ? (
                <PersonalityAvatar
                  avatarKey={personality.avatarKey}
                  size={28}
                />
              ) : (
                <MessageSquare className="size-3.5" />
              )}
            </span>
          )}
          <span className="truncate text-sm font-semibold">{data.agent}</span>
        </div>
        <div className="text-muted-foreground flex shrink-0 items-center gap-3 text-xs">
          <button
            type="button"
            disabled={open.isPending}
            onClick={() => void open.mutateAsync({ id: data.agentId })}
            className="hover:text-foreground transition-colors"
          >
            Open chat
          </button>
          <button
            type="button"
            onClick={onOpenDetails}
            className="hover:text-foreground transition-colors"
          >
            Details
          </button>
        </div>
      </div>
      <div className={`${PROSE_CLASSES} px-3 pt-1 pb-2.5`}>
        <Markdown remarkPlugins={[remarkGfm]}>{data.reply}</Markdown>
      </div>
    </div>
  );
}
