"use client";

import { useState } from "react";
import Link from "next/link";
import { Cigarette, Mail, MessageSquareText, Play, Square } from "lucide-react";
import { trpc, type RouterOutputs } from "~/clients/trpc";
import { showTrpcErrorToast } from "~/components/core/toast-notifications";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "~/components/ui/card";
import { Label } from "~/components/ui/label";
import { Spinner } from "~/components/ui/spinner";
import { Switch } from "~/components/ui/switch";
import dayjs from "~/lib/dayjs";
import { onlyOwnerCanStart } from "~/server/office/spaces/free-time";
import { FreeTimeButton } from "./free-time-button";
import { relative, stamp } from "./office-model";
import { SmokeBreakThread } from "./smoke-break-thread";

export type SmokeBreaksData = RouterOutputs["office"]["getSmokeBreaks"];
export type SmokeBreakNight = SmokeBreaksData["breaks"][number];

// A space's night: the settings go through the space, the nightly switch
// is the owner's, and the email is per member.
export type SmokeBreakSpace = {
  id: string;
  name: string;
  role: "owner" | "member";
  ownerName: string;
};

// What the office read before the night: proof the ideas come from the
// real business, not from thin air.
function ContextLine({ night }: { night: SmokeBreakNight }) {
  const c = night.context;
  if (!c) return null;
  const parts = [
    [c.memories, "memories"],
    [c.knowledge, "knowledge docs"],
    [c.radar, "Radar signals"],
    [c.asks, "of your asks"],
    [c.results, "task reports"],
  ] as const;
  const shown = parts.filter(([n]) => n > 0);
  if (shown.length === 0) return null;
  return (
    <p className="text-muted-foreground text-xs">
      Read first: {shown.map(([n, label]) => `${n} ${label}`).join(", ")}.
    </p>
  );
}

// Who couldn't speak that night, and why (a model out of credits, a key
// missing, a reply that never came).
function QuietList({ night }: { night: SmokeBreakNight }) {
  const entries = Object.entries(night.quiet ?? {});
  if (entries.length === 0) return null;
  const nameOf = (id: string) =>
    night.participants.find((p) => p.id === id)?.name ?? id;
  return (
    <ul className="text-muted-foreground mt-1 flex flex-col gap-0.5 text-xs">
      {entries.map(([id, reason]) => (
        <li key={id}>
          <span className="font-medium">{nameOf(id)}</span> stayed quiet:{" "}
          {reason}
        </li>
      ))}
    </ul>
  );
}

// Last night at the dumpster: the top ideas, who proposed them, whether
// the morning email went out, and the knobs: replay it on the map, read
// the whole thread, run one now, turn it or the email off.
export function SmokeBreakCard({
  data,
  isLoading,
  error,
  nowMs,
  replaying,
  onReplay,
  onStopReplay,
  preview = false,
  space = null,
}: {
  data: SmokeBreaksData | undefined;
  isLoading: boolean;
  error: string | null;
  nowMs: number;
  replaying: boolean;
  onReplay: (night: SmokeBreakNight) => void;
  onStopReplay: () => void;
  preview?: boolean;
  space?: SmokeBreakSpace | null;
}) {
  const utils = trpc.useUtils();
  const setMine = trpc.office.setSmokeBreakSettings.useMutation();
  const setSpace = trpc.office.spaces.setSettings.useMutation();
  const setSettings = space ? setSpace : setMine;
  const [threadOpen, setThreadOpen] = useState(false);

  const isOwner = space === null || space.role === "owner";
  const latest = data?.breaks[0] ?? null;
  const running = latest?.status === "running";
  const lastGood = data?.breaks.find((b) => b.status === "succeeded") ?? null;

  const handleSetting = async (patch: {
    enabled?: boolean;
    email?: boolean;
  }) => {
    try {
      if (space) {
        await setSpace.mutateAsync({
          spaceId: space.id,
          smokeBreakEnabled: patch.enabled,
          emailIdeas: patch.email,
        });
        await utils.office.spaces.getSmokeBreaks.invalidate({ spaceId: space.id });
      } else {
        await setMine.mutateAsync(patch);
        await utils.office.getSmokeBreaks.invalidate();
      }
      void utils.trustclaw.getAutoRuns.invalidate();
    } catch (err) {
      showTrpcErrorToast(err);
    }
  };

  return (
    <Card className="gap-3 py-4">
      <CardHeader className="flex flex-row items-center justify-between px-4">
        <CardTitle className="flex items-center gap-2 text-sm">
          <Cigarette className="size-4" />
          Smoke break
        </CardTitle>
        <Badge variant="secondary" className="tabular-nums">
          {space ? "4:30 AM" : "4–6 AM"}
        </Badge>
      </CardHeader>
      <CardContent className="flex flex-col gap-3 px-4">
        {isLoading && !data ? (
          <div className="flex items-center gap-2 text-sm">
            <Spinner className="size-4" /> Loading…
          </div>
        ) : error ? (
          <p className="text-destructive text-sm">{error}</p>
        ) : !data ? null : (
          <>
            <p className="text-muted-foreground text-xs">
              {space
                ? "Out at the dumpster, the bots seated here argue from what the space knows, and every member gets the top ideas, each from their own Gmail."
                : "Out at the dumpster, your agents argue about the business, and the top ideas land in your inbox. Claude joins while you have a key for it and fewer than three agents."}
              {data.nextRunAt ? ` Next: ${stamp(data.nextRunAt)}.` : ""}
            </p>

            {running && latest && (
              <div className="bg-primary/10 flex flex-col gap-1.5 rounded-lg px-3 py-2.5 text-sm">
                <div className="flex items-center gap-2 font-medium">
                  <Spinner className="size-4" />
                  {latest.round > 0
                    ? `Out back, round ${latest.round} of 3`
                    : "Combing through everything before they head out"}
                </div>
                <ContextLine night={latest} />
                {latest.transcript.length > 0 && (
                  <p className="text-xs leading-snug">
                    <span className="font-medium">
                      {latest.transcript[latest.transcript.length - 1]?.speaker}
                      :
                    </span>{" "}
                    {latest.transcript[latest.transcript.length - 1]?.text}
                  </p>
                )}
                <p className="text-muted-foreground text-xs">
                  Started {relative(latest.startedAt, nowMs)}. Watch it live on
                  the map.
                </p>
              </div>
            )}

            {latest?.status === "failed" && (
              <div className="text-xs">
                <p className="text-destructive">
                  The last one failed: {latest.error ?? "unknown error"}
                </p>
                <QuietList night={latest} />
              </div>
            )}

            {lastGood?.verdict ? (
              <div className="flex flex-col gap-2.5">
                <ContextLine night={lastGood} />
                <div className="text-xs">
                  <span className="font-medium">
                    {dayjs(lastGood.dayKey).format("ddd MMM D")}
                  </span>
                  <span className="text-muted-foreground">
                    {" "}
                    · {lastGood.verdict.mood}
                  </span>
                </div>
                <ol className="flex flex-col gap-2">
                  {lastGood.verdict.ideas.map((idea, i) => (
                    <li
                      key={`${idea.title}-${i}`}
                      className="bg-muted/40 rounded-lg px-3 py-2.5"
                    >
                      <div className="flex items-baseline gap-2">
                        <span className="font-heading text-muted-foreground text-sm font-semibold tabular-nums">
                          {i + 1}
                        </span>
                        <span className="text-sm leading-snug font-semibold">
                          {idea.title}
                        </span>
                      </div>
                      <p className="text-muted-foreground mt-1 text-xs leading-snug">
                        {idea.summary}
                      </p>
                      <p className="mt-1.5 text-xs">
                        <span className="font-medium">{idea.proposedBy}</span>
                        {idea.backers.length ? (
                          <span className="text-muted-foreground">
                            {" "}
                            · backed by {idea.backers.join(", ")}
                          </span>
                        ) : null}
                      </p>
                      <details className="mt-1 text-xs">
                        <summary className="text-muted-foreground cursor-pointer select-none">
                          How it came about
                        </summary>
                        <p className="mt-1 leading-snug">
                          {idea.howItCameAbout}
                        </p>
                        {idea.pushback && (
                          <p className="text-muted-foreground mt-1 leading-snug">
                            Pushback: {idea.pushback}
                          </p>
                        )}
                      </details>
                      {(idea.owner ?? idea.sources.length > 0) && (
                        <p className="text-muted-foreground mt-1 text-xs">
                          {idea.owner ? `Owner: ${idea.owner}` : ""}
                          {idea.owner && idea.sources.length ? " · " : ""}
                          {idea.sources.length
                            ? `Drew on: ${idea.sources.join("; ")}`
                            : ""}
                        </p>
                      )}
                      <p className="mt-1.5 text-xs">
                        <span className="font-medium">First step:</span>{" "}
                        {idea.nextStep}
                      </p>
                    </li>
                  ))}
                </ol>
                <QuietList night={lastGood} />
                <p className="text-muted-foreground flex items-center gap-1.5 text-xs">
                  <Mail className="size-3.5 shrink-0" />
                  {space && lastGood.emailSentAt ? (
                    <span>
                      Emailed to{" "}
                      {Object.values(lastGood.emails).filter((v) => v === "sent").length}{" "}
                      {Object.values(lastGood.emails).filter((v) => v === "sent").length === 1 ? "member" : "members"}{" "}
                      at {dayjs(lastGood.emailSentAt).format("h:mm A")}
                      {lastGood.emailError ? `; not to ${lastGood.emailError}` : "."}
                    </span>
                  ) : lastGood.emailSentAt ? (
                    <span>
                      Emailed to {lastGood.emailTo} at{" "}
                      {dayjs(lastGood.emailSentAt).format("h:mm A")}.
                    </span>
                  ) : lastGood.emailError ? (
                    <span className="text-destructive">
                      Email not sent: {lastGood.emailError}{" "}
                      <Link href="/dashboard/toolkits" className="underline">
                        Toolkits
                      </Link>
                    </span>
                  ) : (
                    <span>Email was off for this one.</span>
                  )}
                </p>
                <div className="flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    variant={replaying ? "secondary" : "default"}
                    className="h-8"
                    onClick={() =>
                      replaying ? onStopReplay() : onReplay(lastGood)
                    }
                    disabled={lastGood.transcript.length === 0}
                  >
                    {replaying ? (
                      <Square className="size-4" />
                    ) : (
                      <Play className="size-4" />
                    )}
                    {replaying ? "Stop replay" : "Replay on the map"}
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-8"
                    onClick={() => setThreadOpen(true)}
                    disabled={lastGood.transcript.length === 0}
                  >
                    <MessageSquareText className="size-4" />
                    Read the thread
                  </Button>
                </div>
              </div>
            ) : !running ? (
              <p className="text-muted-foreground text-sm">
                No smoke break yet.{" "}
                {!space
                  ? "Your agents come out"
                  : data.hasClaude
                    ? "Claude and the seated bots come out"
                    : "The seated bots come out"}{" "}
                for the first one.
              </p>
            ) : null}

            <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3">
              <div className="flex items-center gap-4">
                <div className="flex items-center gap-2">
                  <Switch
                    id="smoke-enabled"
                    checked={data.enabled}
                    disabled={preview || setSettings.isPending || !isOwner}
                    onCheckedChange={(enabled) =>
                      void handleSetting({ enabled })
                    }
                  />
                  <Label htmlFor="smoke-enabled" className="text-xs">
                    Nightly
                  </Label>
                </div>
                <div className="flex items-center gap-2">
                  <Switch
                    id="smoke-email"
                    checked={data.email}
                    disabled={preview || setSettings.isPending}
                    onCheckedChange={(email) => void handleSetting({ email })}
                  />
                  <Label htmlFor="smoke-email" className="text-xs">
                    Email me
                  </Label>
                </div>
              </div>
              {(isOwner || running) && (
                <FreeTimeButton
                  live={running}
                  disabled={preview}
                  spaceId={space?.id}
                />
              )}
            </div>
            {space && !isOwner && (
              <p className="text-muted-foreground text-xs">
                {onlyOwnerCanStart(space.ownerName)}
              </p>
            )}
          </>
        )}
      </CardContent>
      <SmokeBreakThread
        night={lastGood}
        open={threadOpen}
        onOpenChange={setThreadOpen}
      />
    </Card>
  );
}
