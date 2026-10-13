"use client";

import Link from "next/link";
import { Send } from "lucide-react";
import type { RouterOutputs } from "~/clients/trpc";
import { trpc } from "~/clients/trpc";
import dayjs from "~/lib/dayjs";
import { Button } from "~/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "~/components/ui/card";
import { Label } from "~/components/ui/label";
import { Separator } from "~/components/ui/separator";
import { Spinner } from "~/components/ui/spinner";
import { Switch } from "~/components/ui/switch";
import {
  showSuccessToast,
  showTrpcErrorToast,
} from "~/components/core/toast-notifications";
import { SlackChannelForm } from "./slack-channel-form";

type SlackSettings = RouterOutputs["radar"]["getSettings"]["slack"];

export function SlackSenderCard({
  slack,
  channelId,
  channelLabel,
}: {
  slack: SlackSettings;
  channelId: string;
  channelLabel: string;
}) {
  const utils = trpc.useUtils();
  const invalidate = () => {
    void utils.radar.getSettings.invalidate();
    void utils.radar.getSummary.invalidate();
  };
  const setSender = trpc.radar.setSlackSender.useMutation({
    onSuccess: invalidate,
  });
  const sendTest = trpc.radar.sendSlackTest.useMutation({
    onSettled: invalidate,
  });

  const connected = slack.myConnection.connected;
  const switchDisabled =
    setSender.isPending || (!connected && !slack.senderIsMe);

  const handleToggle = async (enabled: boolean) => {
    try {
      const result = await setSender.mutateAsync({ enabled });
      showSuccessToast(
        result.senderEmail
          ? `Radar now posts to Slack as ${result.senderEmail}`
          : "Slack publishing is paused",
      );
    } catch (error) {
      showTrpcErrorToast(error);
    }
  };

  const handleTest = async () => {
    try {
      await sendTest.mutateAsync({});
      showSuccessToast(`Test message sent to ${channelLabel}`);
    } catch (error) {
      showTrpcErrorToast(error);
    }
  };

  return (
    <Card className="gap-4">
      <CardHeader>
        <CardTitle className="text-base">Slack</CardTitle>
        <CardDescription>
          {`Signals, escalations and roster changes post to ${channelLabel} (${channelId}) from one teammate's connected Slack account.`}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div
          className={
            slack.senderEmail
              ? "bg-muted rounded-md px-3 py-2 text-sm"
              : "border-chart-4/30 bg-chart-4/10 rounded-md border px-3 py-2 text-sm"
          }
        >
          {slack.senderEmail ? (
            <p>
              {`Posting as ${slack.senderEmail}${slack.senderIsMe ? " (you)" : ""}`}
              {slack.senderSetAt && (
                <span className="text-muted-foreground">
                  {`, since ${dayjs(slack.senderSetAt).fromNow()}`}
                </span>
              )}
            </p>
          ) : (
            <p>
              {`No sender: publishing paused. ${slack.waitingSignals} signals waiting.`}
            </p>
          )}
        </div>

        <div className="flex items-start justify-between gap-4">
          <div className="space-y-1">
            <Label htmlFor="radar-slack-sender">
              Post to Slack from my connected Slack account
            </Label>
            {!connected && !slack.senderIsMe ? (
              <p className="text-muted-foreground text-xs">
                <Link
                  href="/dashboard/toolkits"
                  className="text-primary underline-offset-4 hover:underline"
                >
                  Connect Slack in Toolkits first
                </Link>
                {slack.myConnection.reason
                  ? ` (${slack.myConnection.reason})`
                  : null}
              </p>
            ) : slack.senderEmail && !slack.senderIsMe ? (
              <p className="text-muted-foreground text-xs">
                {`Turning this on replaces ${slack.senderEmail} as the sender.`}
              </p>
            ) : (
              <p className="text-muted-foreground text-xs">
                You must be a member of the channel.
              </p>
            )}
          </div>
          <Switch
            id="radar-slack-sender"
            checked={slack.senderIsMe}
            disabled={switchDisabled}
            onCheckedChange={(enabled) => void handleToggle(enabled)}
          />
        </div>

        <div className="flex flex-col gap-2 sm:flex-row">
          <Button
            variant="outline"
            onClick={() => void handleTest()}
            disabled={!slack.senderEmail || sendTest.isPending}
          >
            {sendTest.isPending ? <Spinner /> : <Send />}
            Send test message
          </Button>
          {slack.senderEmail && !slack.senderIsMe && (
            <Button
              variant="ghost"
              onClick={() => void handleToggle(false)}
              disabled={setSender.isPending}
            >
              Pause publishing
            </Button>
          )}
        </div>

        <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm sm:grid-cols-3">
          <div>
            <dt className="text-muted-foreground text-xs">Waiting</dt>
            <dd className="tabular-nums">{slack.waitingSignals}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground text-xs">Unconfirmed</dt>
            <dd className="tabular-nums">{slack.unconfirmed}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground text-xs">
              Skipped as stale (30d)
            </dt>
            <dd className="tabular-nums">{slack.skippedStale30d}</dd>
          </div>
        </dl>
        <div className="space-y-1 text-xs">
          <p className="text-muted-foreground">
            {slack.lastOkAt
              ? `Last delivered ${dayjs(slack.lastOkAt).fromNow()}`
              : "Nothing delivered yet"}
          </p>
          {slack.lastError && (
            <p className="text-destructive">
              {`Last error: ${slack.lastError}${
                slack.lastErrorAt
                  ? `, ${dayjs(slack.lastErrorAt).fromNow()}`
                  : ""
              }`}
            </p>
          )}
        </div>

        <Separator />

        <SlackChannelForm channelId={channelId} channelLabel={channelLabel} />
      </CardContent>
    </Card>
  );
}
