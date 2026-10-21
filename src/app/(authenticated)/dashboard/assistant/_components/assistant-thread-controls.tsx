"use client";

import { useRouter } from "next/navigation";
import { MessageSquare } from "lucide-react";
import { trpc } from "~/clients/trpc";
import {
  showSuccessToast,
  showTrpcErrorToast,
} from "~/components/core/toast-notifications";
import { Button } from "~/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "~/components/ui/card";
import { Label } from "~/components/ui/label";
import { Spinner } from "~/components/ui/spinner";
import { Switch } from "~/components/ui/switch";

export function AssistantThreadControls() {
  const router = useRouter();
  const utils = trpc.useUtils();
  const settings = trpc.assistant.thread.settings.useQuery();
  const open = trpc.assistant.thread.open.useMutation({
    onSuccess: () => void utils.trustclaw.getConversations.invalidate(),
  });
  const route = trpc.assistant.thread.setTelegramRouting.useMutation({
    onSuccess: () => void utils.assistant.thread.settings.invalidate(),
  });

  const openThread = async () => {
    try {
      await open.mutateAsync();
      router.push("/dashboard");
    } catch (error) {
      showTrpcErrorToast(error);
    }
  };

  const toggleTelegram = async (enabled: boolean) => {
    try {
      await route.mutateAsync({ enabled });
      showSuccessToast(
        enabled
          ? "Telegram now talks to your Assistant thread."
          : "Telegram is back on its own conversation.",
      );
    } catch (error) {
      showTrpcErrorToast(error);
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>Assistant thread</CardTitle>
        <CardDescription>
          One conversation, shared by the web app and Telegram, that knows your
          sources. It reads your connected apps, drafts replies in Gmail when
          you ask, and never sends, posts or schedules anything.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <Button
          className="min-h-11"
          disabled={open.isPending}
          onClick={() => void openThread()}
        >
          {open.isPending ? (
            <Spinner />
          ) : (
            <MessageSquare aria-hidden="true" className="size-4" />
          )}
          Open Assistant chat
        </Button>
        <div className="flex items-center gap-3">
          <Switch
            id="assistant-telegram"
            checked={settings.data?.telegramRouted ?? false}
            disabled={
              settings.isLoading ||
              !settings.data?.telegramLinked ||
              route.isPending
            }
            onCheckedChange={(checked) => void toggleTelegram(checked)}
          />
          <Label htmlFor="assistant-telegram" className="text-sm font-normal">
            {settings.data?.telegramLinked
              ? "Route Telegram to the Assistant"
              : "Link Telegram in Settings to route it here"}
          </Label>
        </div>
      </CardContent>
    </Card>
  );
}
