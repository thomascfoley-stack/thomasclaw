"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { ExternalLink, MessageCircle, Pause, Play, Zap } from "lucide-react";
import { trpc } from "~/clients/trpc";
import {
  showSuccessToast,
  showTrpcErrorToast,
} from "~/components/core/toast-notifications";
import { Button } from "~/components/ui/button";
import { Spinner } from "~/components/ui/spinner";
import type { OfficeBot } from "./office-model";

// Commands for this app's own agents. Feed bots take commands on the
// platform they live on, so they get a note instead.
export function BotActions({
  bot,
  feedName,
  compact = false,
}: {
  bot: OfficeBot;
  feedName: string | null;
  // Small buttons for an inbox row; the note for feed bots is dropped.
  compact?: boolean;
}) {
  const router = useRouter();
  const utils = trpc.useUtils();
  const openChat = trpc.trustclaw.setActiveConversation.useMutation();
  const runNow = trpc.trustclaw.runCronJobNow.useMutation();
  const toggle = trpc.trustclaw.toggleCronJob.useMutation();
  const pickModel = trpc.trustclaw.updateSettings.useMutation();
  const action = bot.action;
  const size = compact ? "h-7 px-2 text-xs" : "h-10 md:h-8";

  if (!action) {
    if (compact) return null;
    return (
      <p className="text-muted-foreground text-xs">
        Commands for this bot go through {feedName ?? "its own platform"}. The
        office shows what it last reported.
      </p>
    );
  }

  if (action.kind === "link") {
    return (
      <Button asChild size="sm" variant="outline" className={size}>
        <Link href={action.href}>
          <ExternalLink className="size-4" />
          {action.label}
        </Link>
      </Button>
    );
  }

  if (action.kind === "model") {
    const handlePick = async () => {
      try {
        await pickModel.mutateAsync({ anthropicModel: action.modelId });
        await Promise.all([
          utils.trustclaw.getInstance.invalidate(),
          utils.office.getOffice.invalidate(),
        ]);
        router.push("/dashboard");
      } catch (error) {
        showTrpcErrorToast(error);
      }
    };
    return (
      <Button
        size="sm"
        className={size}
        onClick={() => void handlePick()}
        disabled={pickModel.isPending}
      >
        {pickModel.isPending ? (
          <Spinner className="size-4" />
        ) : (
          <MessageCircle className="size-4" />
        )}
        Chat with {bot.name}
      </Button>
    );
  }

  if (action.kind === "chat") {
    const handleOpen = async () => {
      try {
        await openChat.mutateAsync({ id: action.conversationId });
        await utils.trustclaw.getConversations.invalidate();
        router.push("/dashboard");
      } catch (error) {
        showTrpcErrorToast(error);
      }
    };
    return (
      <Button
        size="sm"
        className={size}
        onClick={() => void handleOpen()}
        disabled={openChat.isPending}
      >
        {openChat.isPending ? (
          <Spinner className="size-4" />
        ) : (
          <MessageCircle className="size-4" />
        )}
        Open chat
      </Button>
    );
  }

  const handleRun = async () => {
    try {
      await runNow.mutateAsync({ jobId: action.jobId });
      showSuccessToast("Started a run");
      await utils.office.getOffice.invalidate();
    } catch (error) {
      showTrpcErrorToast(error);
    }
  };
  const handleToggle = async () => {
    try {
      await toggle.mutateAsync({
        jobId: action.jobId,
        enabled: !action.enabled,
      });
      showSuccessToast(action.enabled ? "Paused" : "Resumed");
      await Promise.all([
        utils.office.getOffice.invalidate(),
        utils.trustclaw.getCronJobs.invalidate(),
        utils.trustclaw.getAutoRuns.invalidate(),
      ]);
    } catch (error) {
      showTrpcErrorToast(error);
    }
  };
  return (
    <div className="flex flex-wrap gap-2">
      <Button
        size="sm"
        className={size}
        onClick={() => void handleRun()}
        disabled={runNow.isPending || bot.status === "working"}
      >
        {runNow.isPending ? (
          <Spinner className="size-4" />
        ) : (
          <Zap className="size-4" />
        )}
        Run now
      </Button>
      <Button
        size="sm"
        variant="outline"
        className={size}
        onClick={() => void handleToggle()}
        disabled={toggle.isPending}
      >
        {toggle.isPending ? (
          <Spinner className="size-4" />
        ) : action.enabled ? (
          <Pause className="size-4" />
        ) : (
          <Play className="size-4" />
        )}
        {action.enabled ? "Pause" : "Resume"}
      </Button>
    </div>
  );
}
