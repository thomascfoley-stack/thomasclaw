"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { Armchair, Brain, Users } from "lucide-react";
import { trpc } from "~/clients/trpc";
import { ErrorDisplay } from "~/components/core/error-display";
import { showTrpcErrorToast } from "~/components/core/toast-notifications";
import { useHydrated } from "~/components/core/use-hydrated";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "~/components/ui/card";
import { Skeleton } from "~/components/ui/skeleton";
import { Spinner } from "~/components/ui/spinner";
import dayjs from "~/lib/dayjs";

const REASONS: Record<string, string> = {
  unknown: "This invite link isn't one we know. Ask for a fresh one.",
  expired: "This invite expired. Ask for a fresh one.",
  used: "This invite was already used.",
  revoked: "This invite was withdrawn.",
};

export function JoinSpace({ code }: { code: string }) {
  const router = useRouter();
  const utils = trpc.useUtils();
  const hydrated = useHydrated();
  const { data, isLoading, error, refetch } =
    trpc.office.spaces.previewInvite.useQuery({ code });
  const accept = trpc.office.spaces.acceptInvite.useMutation();

  const handleJoin = async () => {
    try {
      const result = await accept.mutateAsync({ code });
      await utils.office.spaces.list.invalidate();
      router.push(`/dashboard/office?space=${result.spaceId}`);
    } catch (err) {
      showTrpcErrorToast(err);
    }
  };

  return (
    <div className="mx-auto flex w-full max-w-lg flex-col gap-4 p-4 md:p-8">
      {isLoading || !hydrated ? (
        <Card>
          <CardHeader>
            <Skeleton className="h-6 w-48" />
            <Skeleton className="h-4 w-72" />
          </CardHeader>
          <CardContent className="flex flex-col gap-2">
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-4 w-2/3" />
            <Skeleton className="h-10 w-28" />
          </CardContent>
        </Card>
      ) : error || !data ? (
        <ErrorDisplay
          message={error?.message ?? "Couldn't read the invite."}
          retryText="Try again"
          onRetry={() => void refetch()}
        />
      ) : !data.ok ? (
        <Card>
          <CardHeader>
            <CardTitle>Can&apos;t join</CardTitle>
            <CardDescription>{REASONS[data.reason]}</CardDescription>
          </CardHeader>
          <CardContent>
            <Button asChild variant="outline">
              <Link href="/dashboard/office">Back to Bot Office</Link>
            </Button>
          </CardContent>
        </Card>
      ) : (
        <Card>
          <CardHeader>
            <CardTitle className="font-heading text-2xl">
              Join {data.spaceName}
            </CardTitle>
            <CardDescription>
              {data.invitedBy} invited {data.email}. A space is a shared
              brain: members seat bots from their own office in it, share
              memory, and get its smoke break&apos;s ideas. Human chat never
              goes in.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-4 text-sm">
            <div className="flex flex-col gap-2">
              <div className="flex items-center gap-2">
                <Users className="text-muted-foreground size-4" />
                <span>
                  {data.members.map((m) => m.name).join(", ")}{" "}
                  <span className="text-muted-foreground">
                    ({data.members.length}{" "}
                    {data.members.length === 1 ? "member" : "members"})
                  </span>
                </span>
              </div>
              <div className="flex items-center gap-2">
                <Armchair className="text-muted-foreground size-4" />
                <span>
                  {data.seatedBots} {data.seatedBots === 1 ? "bot" : "bots"}{" "}
                  seated. Each stays its owner&apos;s; you&apos;ll see names,
                  status and what owners chose to share.
                </span>
              </div>
              <div className="flex items-center gap-2">
                <Brain className="text-muted-foreground size-4" />
                <span>
                  Shared memory lives in this Claw&apos;s HydraDB, in a
                  collection only this space&apos;s members can read. Every
                  item says who it came from.
                </span>
              </div>
            </div>
            <p className="text-muted-foreground text-xs">
              Link valid until {dayjs(data.expiresAt).format("MMM D, h:mm A")}.
            </p>
            {data.alreadyMember ? (
              <Button asChild>
                <Link href={`/dashboard/office?space=${data.spaceId}`}>
                  You&apos;re already in. Open {data.spaceName}
                </Link>
              </Button>
            ) : !data.emailMatches ? (
              <div className="flex flex-col gap-2">
                <Badge variant="destructive" className="self-start">
                  Wrong account
                </Badge>
                <p className="text-muted-foreground text-xs">
                  This invite is for {data.email}. Sign out and sign in with
                  that account to accept it.
                </p>
              </div>
            ) : data.needsVerifiedEmail ? (
              <div className="flex flex-col gap-2">
                <Badge variant="destructive" className="self-start">
                  Email not verified
                </Badge>
                <p className="text-muted-foreground text-xs">
                  Sign in with Google (or verify your email) and open this link
                  again.
                </p>
              </div>
            ) : (
              <Button
                className="h-11 self-start md:h-10"
                onClick={() => void handleJoin()}
                disabled={accept.isPending}
              >
                {accept.isPending && <Spinner className="size-4" />}
                Join {data.spaceName}
              </Button>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
