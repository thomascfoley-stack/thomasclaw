"use client";

import { CalendarClock } from "lucide-react";
import { trpc } from "~/clients/trpc";
import { Button } from "~/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "~/components/ui/card";
import { Spinner } from "~/components/ui/spinner";
import { showTrpcErrorToast } from "~/components/core/toast-notifications";
import { SCAN_DAY_LABELS } from "~/server/radar/config";
import { SCAN_DAYS, type ScanDay } from "~/server/radar/types";

// Mon-Sun toggles for RadarSettings.scanDays: the weekdays (PT) on which the
// scheduled morning activity scan runs. At least one day stays on. Each click
// sends the full day set, so the toggles are disabled while a save is pending:
// two overlapping saves could land out of order and keep the older set.
export function ScanDaysCard({
  scanDays,
  nextScanLabel,
}: {
  scanDays: ScanDay[];
  nextScanLabel: string;
}) {
  const utils = trpc.useUtils();
  const updateSettings = trpc.radar.updateSettings.useMutation({
    onMutate: async ({ scanDays: next }) => {
      if (!next) return;
      await utils.radar.getSettings.cancel();
      utils.radar.getSettings.setData(undefined, (prev) =>
        prev
          ? { ...prev, settings: { ...prev.settings, scanDays: next } }
          : prev,
      );
    },
    onSettled: () => {
      void utils.radar.getSettings.invalidate();
      void utils.radar.getSummary.invalidate();
    },
  });

  const toggle = async (day: ScanDay) => {
    if (updateSettings.isPending) return;
    const on = scanDays.includes(day);
    const next = SCAN_DAYS.filter((d) =>
      d === day ? !on : scanDays.includes(d),
    );
    if (next.length === 0) return;
    try {
      await updateSettings.mutateAsync({ scanDays: next });
    } catch (error) {
      showTrpcErrorToast(error);
    }
  };

  return (
    <Card className="gap-4">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          Scan days
          {updateSettings.isPending && <Spinner size="sm" />}
        </CardTitle>
        <CardDescription>
          Scheduled activity scans run once a day in the morning (7 AM PDT / 6
          AM PST) on the days picked here.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div
          role="group"
          aria-label="Scan days"
          className="grid grid-cols-7 gap-1.5"
        >
          {SCAN_DAYS.map((day) => {
            const on = scanDays.includes(day);
            const isLast = on && scanDays.length === 1;
            return (
              <Button
                key={day}
                type="button"
                size="sm"
                variant={on ? "default" : "outline"}
                aria-pressed={on}
                aria-label={SCAN_DAY_LABELS[day].long}
                title={
                  isLast
                    ? "At least one scan day stays on"
                    : SCAN_DAY_LABELS[day].long
                }
                disabled={isLast || updateSettings.isPending}
                className="px-0"
                onClick={() => void toggle(day)}
              >
                {SCAN_DAY_LABELS[day].short}
              </Button>
            );
          })}
        </div>
        <div className="flex items-start gap-2 text-sm">
          <CalendarClock className="text-muted-foreground mt-0.5 size-4 shrink-0" />
          <span className="min-w-0 break-words">
            {`Next scheduled scan: ${nextScanLabel}`}
          </span>
        </div>
        <p className="text-muted-foreground text-xs">
          Run scan now works on any day.
        </p>
      </CardContent>
    </Card>
  );
}
