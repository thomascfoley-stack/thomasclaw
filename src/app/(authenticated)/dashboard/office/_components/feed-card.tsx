"use client";

import { useState } from "react";
import { Cable, RefreshCw, Unplug } from "lucide-react";
import { trpc } from "~/clients/trpc";
import {
  showSuccessToast,
  showTrpcErrorToast,
} from "~/components/core/toast-notifications";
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
import { Button } from "~/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "~/components/ui/card";
import { FeedCardSkeleton } from "./feed-card.skeleton";
import { FeedConnectDialog } from "./feed-connect-dialog";
import { relative, stamp } from "./office-model";

export function FeedCard({ nowMs }: { nowMs: number }) {
  const utils = trpc.useUtils();
  const { data, isLoading, error, refetch } = trpc.office.getFeed.useQuery(
    undefined,
    { refetchInterval: 60_000 },
  );
  const disconnect = trpc.office.disconnectFeed.useMutation();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);

  if (isLoading) return <FeedCardSkeleton />;
  if (error || !data) {
    return (
      <Card className="gap-2 py-4">
        <CardContent className="flex items-center justify-between gap-2 px-4 text-sm">
          <span className="text-muted-foreground">
            Couldn&apos;t load the feed settings.
          </span>
          <Button size="sm" variant="outline" onClick={() => void refetch()}>
            Try again
          </Button>
        </CardContent>
      </Card>
    );
  }

  const feed = data.feed;
  const handleDisconnect = async () => {
    try {
      await disconnect.mutateAsync();
      showSuccessToast("Feed disconnected");
      await Promise.all([
        utils.office.getFeed.invalidate(),
        utils.office.getOffice.invalidate(),
      ]);
    } catch (err) {
      showTrpcErrorToast(err);
    }
  };

  return (
    <Card className="gap-3 py-4">
      <CardHeader className="px-4">
        <CardTitle className="flex items-center gap-2 text-sm tracking-wide uppercase">
          <Cable className="size-4" />
          {feed ? feed.name : "Outside bots"}
        </CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-3 px-4 text-sm">
        {feed ? (
          <>
            <div className="text-muted-foreground flex flex-col gap-0.5 text-xs">
              <span>
                Last push:{" "}
                <b className="text-foreground">
                  {feed.receivedAt
                    ? `${stamp(feed.receivedAt.toISOString())} (${relative(feed.receivedAt.toISOString(), nowMs)})`
                    : "none yet"}
                </b>
              </span>
              <span>
                {feed.pushCount} {feed.pushCount === 1 ? "push" : "pushes"},
                token ending {feed.tokenHint}
              </span>
              {feed.lastError && feed.lastErrorAt && (
                <span className="text-destructive">
                  Last rejected push (
                  {relative(feed.lastErrorAt.toISOString(), nowMs)}):{" "}
                  {feed.lastError}
                </span>
              )}
            </div>
            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                variant="outline"
                className="h-10 md:h-8"
                onClick={() => setDialogOpen(true)}
              >
                <RefreshCw className="size-4" />
                Rotate token
              </Button>
              <Button
                size="sm"
                variant="ghost"
                className="text-destructive h-10 md:h-8"
                onClick={() => setConfirmOpen(true)}
                disabled={disconnect.isPending}
              >
                <Unplug className="size-4" />
                Disconnect
              </Button>
            </div>
          </>
        ) : (
          <>
            <p className="text-muted-foreground text-xs">
              Bring bots from another platform onto the floor. Grok Bot&apos;s
              Bot Office already writes status.json every 30 minutes; connect it
              here and each refresh lands on this floor.
            </p>
            <Button
              size="sm"
              className="h-10 self-start md:h-8"
              onClick={() => setDialogOpen(true)}
            >
              <Cable className="size-4" />
              Connect Grok Bot
            </Button>
          </>
        )}
      </CardContent>
      <FeedConnectDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        endpoint={data.endpoint}
        defaultName={feed?.name ?? "Grok Bot"}
        rotating={!!feed}
      />
      <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Disconnect {feed?.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              Its bots leave the floor and its token stops working. What was
              already saved to your knowledge stays.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => void handleDisconnect()}>
              Disconnect
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}
