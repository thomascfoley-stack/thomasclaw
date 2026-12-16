"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { LogOut, UserPlus, Users, X } from "lucide-react";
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
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "~/components/ui/card";
import { Spinner } from "~/components/ui/spinner";
import dayjs from "~/lib/dayjs";
import { InviteDialog } from "./invite-dialog";
import { relative } from "./office-model";

// Who's in the space, the open invites (owner only), invite, remove, leave.
export function SpaceMembersCard({
  spaceId,
  spaceName,
  nowMs,
}: {
  spaceId: string;
  spaceName: string;
  nowMs: number;
}) {
  const router = useRouter();
  const utils = trpc.useUtils();
  const { data, isLoading, error, refetch } = trpc.office.spaces.get.useQuery(
    { spaceId },
    { refetchInterval: 60_000 },
  );
  const remove = trpc.office.spaces.removeMember.useMutation();
  const revoke = trpc.office.spaces.revokeInvite.useMutation();
  const leave = trpc.office.spaces.leave.useMutation();
  const [inviteOpen, setInviteOpen] = useState(false);
  const [removing, setRemoving] = useState<{
    userId: string;
    name: string;
  } | null>(null);
  const [leaving, setLeaving] = useState(false);

  const refresh = () =>
    Promise.all([
      utils.office.spaces.get.invalidate({ spaceId }),
      utils.office.spaces.getOffice.invalidate({ spaceId }),
      utils.office.spaces.getLog.invalidate({ spaceId }),
    ]);
  const handleRemove = async () => {
    if (!removing) return;
    try {
      await remove.mutateAsync({ spaceId, userId: removing.userId });
      showSuccessToast(`Removed ${removing.name}`);
      setRemoving(null);
      await refresh();
    } catch (err) {
      showTrpcErrorToast(err);
    }
  };
  const handleRevoke = async (inviteId: string) => {
    try {
      await revoke.mutateAsync({ spaceId, inviteId });
      await refresh();
    } catch (err) {
      showTrpcErrorToast(err);
    }
  };
  const handleLeave = async () => {
    try {
      await leave.mutateAsync({ spaceId });
      await utils.office.spaces.list.invalidate();
      router.push("/dashboard/office");
    } catch (err) {
      showTrpcErrorToast(err);
    }
  };

  return (
    <Card className="gap-3 py-4">
      <CardHeader className="flex flex-row items-center justify-between px-4">
        <CardTitle className="flex items-center gap-2 text-sm">
          <Users className="size-4" />
          Members
        </CardTitle>
        {data?.role === "owner" && !data.company && (
          <Button
            size="sm"
            variant="outline"
            className="h-8"
            onClick={() => setInviteOpen(true)}
          >
            <UserPlus className="size-4" />
            Invite
          </Button>
        )}
      </CardHeader>
      <CardContent className="flex flex-col gap-3 px-4 text-sm">
        {isLoading && !data ? (
          <div className="flex items-center gap-2">
            <Spinner className="size-4" /> Loading…
          </div>
        ) : error || !data ? (
          <div className="flex items-center justify-between gap-2">
            <span className="text-muted-foreground">
              Couldn&apos;t load the members.
            </span>
            <Button size="sm" variant="outline" onClick={() => void refetch()}>
              Try again
            </Button>
          </div>
        ) : (
          <>
            {data.company && (
              <p className="text-muted-foreground text-xs">
                The company brain: everyone with a {data.name} account is in it.
                Reading it is automatic; what you add is always your choice.
              </p>
            )}
            <ul className="flex flex-col gap-1.5">
              {data.members.map((m) => (
                <li
                  key={m.userId}
                  className="bg-muted/40 flex items-center justify-between gap-2 rounded-lg px-2.5 py-2"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate font-medium">
                        {m.name}
                        {m.mine ? " (you)" : ""}
                      </span>
                      <Badge variant="secondary" className="text-[10px]">
                        {m.role}
                      </Badge>
                    </div>
                    <div className="text-muted-foreground truncate text-xs">
                      {m.email ? `${m.email} · ` : ""}joined{" "}
                      {relative(m.joinedAt, nowMs)}
                    </div>
                  </div>
                  {data.role === "owner" &&
                    !data.company &&
                    m.role !== "owner" && (
                      <Button
                        size="icon"
                        variant="ghost"
                        className="text-muted-foreground hover:text-destructive size-8 shrink-0"
                        aria-label={`Remove ${m.name}`}
                        onClick={() =>
                          setRemoving({ userId: m.userId, name: m.name })
                        }
                      >
                        <X className="size-4" />
                      </Button>
                    )}
                </li>
              ))}
            </ul>
            {data.invites.length > 0 && (
              <div className="text-xs">
                <div className="text-muted-foreground mb-1 font-medium">
                  Open invites
                </div>
                <ul className="flex flex-col gap-1">
                  {data.invites.map((inv) => (
                    <li
                      key={inv.id}
                      className="flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <div className="truncate">
                          {inv.email ?? `Link ending in ${inv.codeHint}`}
                        </div>
                        <div className="text-muted-foreground">
                          {inv.email
                            ? ""
                            : `${inv.useCount} of ${inv.maxUses} joined · `}
                          expires {dayjs(inv.expiresAt).format("MMM D")}
                        </div>
                      </div>
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-7 px-2 text-xs"
                        disabled={revoke.isPending}
                        onClick={() => void handleRevoke(inv.id)}
                      >
                        Withdraw
                      </Button>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {data.role !== "owner" && !data.company && (
              <Button
                size="sm"
                variant="ghost"
                className="text-muted-foreground h-8 self-start"
                onClick={() => setLeaving(true)}
              >
                <LogOut className="size-4" />
                Leave this space
              </Button>
            )}
          </>
        )}
      </CardContent>
      <InviteDialog
        open={inviteOpen}
        onOpenChange={setInviteOpen}
        spaceId={spaceId}
        spaceName={spaceName}
      />
      <AlertDialog
        open={!!removing}
        onOpenChange={(open) => {
          if (!open) setRemoving(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove {removing?.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              Their access ends on their next request and their bots leave the
              floor. What they already shared stays until you delete it. All of
              this space&apos;s invite links stop working too, so that they
              can&apos;t come back with one.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => void handleRemove()}>
              Remove
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <AlertDialog open={leaving} onOpenChange={setLeaving}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Leave {spaceName}?</AlertDialogTitle>
            <AlertDialogDescription>
              Your bots leave the floor and stop sharing. What you already
              shared stays. You&apos;d need an invite link to come back.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Stay</AlertDialogCancel>
            <AlertDialogAction onClick={() => void handleLeave()}>
              Leave
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}
