"use client";

import { useState } from "react";
import { Cable, KeyRound, Plus, X } from "lucide-react";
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
import { AgentsCardSkeleton } from "./agents-card.skeleton";
import { BringAgentDialog } from "./bring-agent-dialog";
import { relative, stamp } from "./office-model";

// Agents you brought: every live pass (name, last use, when it expires,
// revoke), the last push, and "Bring an agent".
export function AgentsCard({ nowMs }: { nowMs: number }) {
  const utils = trpc.useUtils();
  const { data, isLoading, error, refetch } = trpc.office.getFeed.useQuery(
    undefined,
    { refetchInterval: 60_000 },
  );
  const revoke = trpc.office.revokeAgentPass.useMutation();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [revoking, setRevoking] = useState<{ id: string; name: string } | null>(
    null,
  );

  if (isLoading) return <AgentsCardSkeleton />;
  if (error || !data) {
    return (
      <Card className="gap-2 py-4">
        <CardContent className="flex items-center justify-between gap-2 px-4 text-sm">
          <span className="text-muted-foreground">
            Couldn&apos;t load your agents&apos; passes.
          </span>
          <Button size="sm" variant="outline" onClick={() => void refetch()}>
            Try again
          </Button>
        </CardContent>
      </Card>
    );
  }

  const { feed, passes } = data;
  const handleRevoke = async () => {
    if (!revoking) return;
    try {
      await revoke.mutateAsync({ passId: revoking.id });
      showSuccessToast(`Revoked ${revoking.name}'s pass`);
      setRevoking(null);
      await utils.office.getFeed.invalidate();
    } catch (err) {
      showTrpcErrorToast(err);
    }
  };

  return (
    <Card className="gap-3 py-4">
      <CardHeader className="flex flex-row items-center justify-between px-4">
        <CardTitle className="flex items-center gap-2 text-sm tracking-wide uppercase">
          <Cable className="size-4" />
          Agents you brought
        </CardTitle>
        <Button
          size="sm"
          variant={passes.length ? "outline" : "default"}
          className="h-8"
          onClick={() => setDialogOpen(true)}
        >
          <Plus className="size-4" />
          Bring an agent
        </Button>
      </CardHeader>
      <CardContent className="flex flex-col gap-3 px-4 text-sm">
        {passes.length === 0 ? (
          <p className="text-muted-foreground text-xs">
            Bring bots from another platform onto the floor. Grok Bot&apos;s
            Bot Office already writes status.json every 30 minutes; give it a
            pass and each refresh lands here and in your memory, along with
            everything else that happens inside it (messages, routine results,
            files, failures), and in any space you seat its bots in.
          </p>
        ) : (
          <ul className="flex flex-col gap-1.5">
            {passes.map((pass) => (
              <li
                key={pass.id}
                className="bg-muted/40 flex items-start justify-between gap-2 rounded-lg px-2.5 py-2"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <KeyRound className="text-muted-foreground size-3.5 shrink-0" />
                    <span className="truncate font-medium">{pass.name}</span>
                    <span className="text-muted-foreground font-mono text-[11px]">
                      …{pass.tokenHint}
                    </span>
                  </div>
                  <div className="text-muted-foreground mt-0.5 text-xs">
                    {pass.lastUsedAt
                      ? `Last reported ${relative(pass.lastUsedAt, nowMs)}, ${pass.useCount} ${pass.useCount === 1 ? "push" : "pushes"}`
                      : "Never used yet"}
                    {" · "}
                    expires {relative(pass.expiresAt, nowMs) || stamp(pass.expiresAt)}
                  </div>
                </div>
                <Button
                  size="icon"
                  variant="ghost"
                  className="text-muted-foreground hover:text-destructive size-8 shrink-0"
                  aria-label={`Revoke ${pass.name}'s pass`}
                  onClick={() => setRevoking({ id: pass.id, name: pass.name })}
                >
                  <X className="size-4" />
                </Button>
              </li>
            ))}
          </ul>
        )}
        {feed && (
          <div className="text-muted-foreground flex flex-col gap-0.5 text-xs">
            <span>
              Last push from {feed.name}:{" "}
              <b className="text-foreground">
                {feed.receivedAt
                  ? `${stamp(feed.receivedAt.toISOString())} (${relative(feed.receivedAt.toISOString(), nowMs)})`
                  : "none yet"}
              </b>
            </span>
            <span>
              In your memory from {feed.name}:{" "}
              <b className="text-foreground">
                {feed.memoryCount === 0
                  ? "nothing yet"
                  : `${feed.memoryCount.toLocaleString()} ${feed.memoryCount === 1 ? "item" : "items"}${
                      feed.lastMemoryAt
                        ? `, latest ${relative(feed.lastMemoryAt.toISOString(), nowMs)}`
                        : ""
                    }`}
              </b>
            </span>
            {feed.lastError && feed.lastErrorAt && (
              <span className="text-destructive">
                Last rejected push ({relative(feed.lastErrorAt.toISOString(), nowMs)}
                ): {feed.lastError}
              </span>
            )}
          </div>
        )}
      </CardContent>
      <BringAgentDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        endpoint={data.endpoint}
        defaultName={passes.length ? "" : "Grok Bot"}
      />
      <AlertDialog
        open={!!revoking}
        onOpenChange={(open) => {
          if (!open) setRevoking(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Revoke {revoking?.name}&apos;s pass?</AlertDialogTitle>
            <AlertDialogDescription>
              Its next push is refused. The desks keep the last snapshot and
              what was already saved to memory stays.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => void handleRevoke()}>
              Revoke
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}
