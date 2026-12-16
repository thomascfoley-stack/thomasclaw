"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Zap } from "lucide-react";
import { trpc } from "~/clients/trpc";
import { cn } from "~/lib/utils";
import { Button } from "~/components/ui/button";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "~/components/ui/alert-dialog";
import { settingsHref } from "../../settings/_components/settings-tabs";
import { useUltraAgentStore } from "./ultra-agent-store";

const KEY_HREF = settingsHref("models", "hydradb-key");

// Only for the team building it: swarm runs don't exist yet, so to anyone else
// the button would ask for a key and then do nothing.
export function UltraAgentToggle({
  conversationId,
}: {
  conversationId: string;
}) {
  const router = useRouter();
  const { data: company } = trpc.office.spaces.company.useQuery(undefined, {
    staleTime: 5 * 60_000,
  });
  const staff = company?.member ?? false;
  const { data } = trpc.trustclaw.getHydraKeyStatus.useQuery(undefined, {
    enabled: staff,
  });
  const on = useUltraAgentStore((s) => s.enabledFor === conversationId);
  const enable = useUltraAgentStore((s) => s.enable);
  const disable = useUltraAgentStore((s) => s.disable);
  const syncConversation = useUltraAgentStore((s) => s.syncConversation);
  const [needsKey, setNeedsKey] = useState(false);

  useEffect(() => {
    syncConversation(conversationId);
  }, [conversationId, syncConversation]);

  const toggle = () => {
    if (on) {
      disable();
      return;
    }
    if (!data?.hasKey) {
      setNeedsKey(true);
      return;
    }
    enable(conversationId);
  };

  if (!staff) return null;

  return (
    <>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        aria-pressed={on}
        onClick={toggle}
        className={cn(
          "h-8 shrink-0 gap-1.5 rounded-lg px-2 text-xs font-medium",
          on
            ? "bg-accent text-foreground"
            : "text-muted-foreground hover:text-foreground",
        )}
      >
        <Zap className="size-3.5" />
        Ultra Agent
      </Button>
      <AlertDialog open={needsKey} onOpenChange={setNeedsKey}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Add your HydraDB API key</AlertDialogTitle>
            <AlertDialogDescription>
              Ultra Agent runs a swarm of agents that share what they find
              through HydraDB. Add your own HydraDB API key in Settings to use
              it.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => router.push(KEY_HREF)}>
              Add key
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
