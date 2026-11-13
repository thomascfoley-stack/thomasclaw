"use client";

import { X } from "lucide-react";
import { trpc } from "~/clients/trpc";
import { Button } from "~/components/ui/button";
import { AgentAvatar } from "./agent-avatar";
import { AgentWorkBody } from "./agent-work-body";

interface AgentSidePanelProps {
  conversationId: string;
  onClose: () => void;
}

// The agent beside its chat: who it is, then everything it is working on.
export function AgentSidePanel({ conversationId, onClose }: AgentSidePanelProps) {
  const { data } = trpc.trustclaw.getConversations.useQuery();
  const agent = data?.conversations.find((c) => c.id === conversationId);
  const name = agent?.title ?? "Agent";

  return (
    <div className="bg-background flex h-full min-h-0 flex-col">
      <div className="flex justify-end p-2">
        <Button
          variant="ghost"
          size="icon"
          className="size-8"
          aria-label="Close agent panel"
          onClick={onClose}
        >
          <X className="size-4" />
        </Button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-6">
        <div className="flex flex-col items-center gap-2 pb-6 text-center">
          <AgentAvatar
            color={agent?.agentColor ?? null}
            look={agent?.agentShape ?? null}
            seed={conversationId}
            size={72}
          />
          <div>
            <p className="text-base font-semibold tracking-tight">{name}</p>
            {agent?.agentRole && (
              <p className="text-muted-foreground text-sm">{agent.agentRole}</p>
            )}
          </div>
        </div>
        <AgentWorkBody conversationId={conversationId} name={name} />
      </div>
    </div>
  );
}
