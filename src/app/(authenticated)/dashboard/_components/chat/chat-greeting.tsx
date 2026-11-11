"use client";

import dayjs from "~/lib/dayjs";
import { authClient } from "~/clients/auth/react";
import { OpenClawLogo } from "~/app/_components/openclaw-logo";
import { trpc } from "~/clients/trpc";
import { AgentAvatar } from "../agents/agent-avatar";

function partOfDay(hour: number): string {
  if (hour < 5) return "Up late";
  if (hour < 12) return "Good morning";
  if (hour < 18) return "Good afternoon";
  return "Good evening";
}

interface ChatGreetingProps {
  conversationId: string;
}

export function ChatGreeting({ conversationId }: ChatGreetingProps) {
  const { data } = authClient.useSession();
  const firstName = data?.user.name?.trim().split(/\s+/)[0];
  const { data: chats } = trpc.trustclaw.getConversations.useQuery();
  const chat = chats?.conversations.find((c) => c.id === conversationId);

  // An agent greets you as itself; any other chat gets the general greeting.
  if (chat?.isAgent) {
    return (
      <div className="animate-in fade-in slide-in-from-bottom-2 flex flex-col items-center gap-4 px-4 pb-6 text-center duration-500 md:pb-8">
        <AgentAvatar
          color={chat.agentColor}
          look={chat.agentShape}
          seed={chat.id}
          size={84}
        />
        <div className="space-y-1.5">
          <h2 className="font-heading text-2xl font-semibold tracking-tight text-balance md:text-4xl">
            {chat.title}
          </h2>
          <p className="text-muted-foreground text-sm md:text-base">
            {chat.agentRole
              ? `${chat.agentRole}. What should I take on?`
              : "What should I take on?"}
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="animate-in fade-in slide-in-from-bottom-2 flex flex-col items-center gap-4 px-4 pb-6 text-center duration-500 md:pb-8">
      <OpenClawLogo size={52} className="opacity-95" />
      <div className="space-y-1.5">
        <h2 className="font-heading text-2xl font-semibold tracking-tight text-balance md:text-4xl">
          {partOfDay(dayjs().hour())}
          {firstName ? `, ${firstName}` : ""}
        </h2>
        <p className="text-muted-foreground text-sm md:text-base">
          What should we get done?
        </p>
      </div>
    </div>
  );
}
