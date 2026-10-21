"use client";

import { useState } from "react";
import { CalendarClock } from "lucide-react";
import dayjs from "~/lib/dayjs";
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
import { Checkbox } from "~/components/ui/checkbox";
import { Input } from "~/components/ui/input";
import { Label } from "~/components/ui/label";
import { Spinner } from "~/components/ui/spinner";
import { Switch } from "~/components/ui/switch";
import { briefTime } from "~/server/assistant/brief/schedule.schema";

export function DailyBriefSchedule() {
  const utils = trpc.useUtils();
  const schedule = trpc.assistant.brief.getSchedule.useQuery();
  const save = trpc.assistant.brief.setSchedule.useMutation({
    onSuccess: () => void utils.assistant.brief.getSchedule.invalidate(),
  });
  const [time, setTime] = useState<string | null>(null);
  const [weekdaysOnly, setWeekdaysOnly] = useState<boolean | null>(null);

  const current = schedule.data;
  const effectiveTime = time ?? current?.time ?? "07:00";
  const effectiveWeekdays = weekdaysOnly ?? current?.weekdaysOnly ?? true;
  const timeValid = briefTime.safeParse(effectiveTime).success;
  const dirty =
    current !== undefined &&
    (effectiveTime !== current.time ||
      effectiveWeekdays !== current.weekdaysOnly);

  const submit = async (enabled: boolean) => {
    try {
      await save.mutateAsync({
        enabled,
        time: effectiveTime,
        weekdaysOnly: effectiveWeekdays,
      });
      setTime(null);
      setWeekdaysOnly(null);
      showSuccessToast(
        enabled ? "Daily brief scheduled." : "Daily brief turned off.",
      );
    } catch (error) {
      showTrpcErrorToast(error);
    }
  };

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle>Daily brief</CardTitle>
          <div className="flex items-center gap-2">
            <Switch
              id="brief-enabled"
              checked={current?.enabled ?? false}
              disabled={!current || save.isPending || !timeValid}
              onCheckedChange={(checked) => void submit(checked)}
            />
            <Label htmlFor="brief-enabled" className="text-sm font-normal">
              {current?.enabled ? "On" : "Off"}
            </Label>
          </div>
        </div>
        <CardDescription>
          A scheduled run of the Assistant thread that writes the brief and, if
          Telegram is linked, sends it there. It reads only; it never drafts or
          contacts anyone.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4 text-sm">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
          <div className="space-y-1">
            <Label htmlFor="brief-time">
              Local time ({current?.timezone ?? "…"})
            </Label>
            <Input
              id="brief-time"
              type="time"
              className="min-h-11 sm:min-h-9"
              value={effectiveTime}
              disabled={!current || save.isPending}
              onChange={(event) => setTime(event.target.value)}
            />
          </div>
          <div className="flex min-h-11 items-center gap-2 sm:min-h-9">
            <Checkbox
              id="brief-weekdays"
              checked={effectiveWeekdays}
              disabled={!current || save.isPending}
              onCheckedChange={(checked) => setWeekdaysOnly(checked === true)}
            />
            <Label htmlFor="brief-weekdays" className="font-normal">
              Weekdays only
            </Label>
          </div>
          <Button
            variant="outline"
            className="min-h-11 sm:min-h-9"
            disabled={!current || !dirty || !timeValid || save.isPending}
            onClick={() => void submit(current?.enabled ?? true)}
          >
            {save.isPending ? (
              <Spinner />
            ) : (
              <CalendarClock aria-hidden="true" className="size-4" />
            )}
            {current?.enabled ? "Save time" : "Save and turn on"}
          </Button>
        </div>
        {current ? (
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
            <dt className="text-muted-foreground">Next run</dt>
            <dd>
              {current.enabled && current.nextRunAt
                ? `${dayjs(current.nextRunAt).format("ddd MMM D, h:mm A")} (${dayjs(current.nextRunAt).fromNow()})`
                : "not scheduled"}
            </dd>
            <dt className="text-muted-foreground">Last run</dt>
            <dd>
              {current.lastRunAt
                ? `${dayjs(current.lastRunAt).fromNow()} · ${current.lastRunStatus ?? "unknown"}`
                : "never"}
            </dd>
          </dl>
        ) : null}
        {current?.lastError ? (
          <p className="text-destructive text-xs">{current.lastError}</p>
        ) : null}
        {current && !current.exactTiming ? (
          <p className="text-muted-foreground text-xs">
            This deployment has no QStash, so due runs are picked up by the
            daily sweep around 7:00 AM Pacific (14:00 UTC). A time at or before
            that runs the same morning; a later time runs the next sweep. Add
            QStash credentials for exact-minute delivery.
          </p>
        ) : null}
      </CardContent>
    </Card>
  );
}
