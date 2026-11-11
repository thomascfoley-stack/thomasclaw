"use client";

import { useEffect, useState } from "react";
import { Globe } from "lucide-react";
import { trpc } from "~/clients/trpc";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { Label } from "~/components/ui/label";
import { UnsavedHint } from "./unsaved-hint";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "~/components/ui/select";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "~/components/ui/card";
import {
  showSuccessToast,
  trpcToastOnError,
} from "~/components/core/toast-notifications";
import { Spinner } from "~/components/ui/spinner";

// Short common list for runtimes without Intl.supportedValuesOf (widely
// available since 2022, but the fallback keeps the card usable everywhere).
const FALLBACK_TIMEZONES = [
  "UTC",
  "America/New_York",
  "America/Chicago",
  "America/Denver",
  "America/Los_Angeles",
  "America/Sao_Paulo",
  "Europe/London",
  "Europe/Paris",
  "Europe/Berlin",
  "Asia/Dubai",
  "Asia/Kolkata",
  "Asia/Singapore",
  "Asia/Shanghai",
  "Asia/Tokyo",
  "Australia/Sydney",
];

function supportedTimezones(): string[] {
  try {
    return Intl.supportedValuesOf("timeZone");
  } catch {
    return FALLBACK_TIMEZONES;
  }
}

function deviceTimezone(): string | null {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone ?? null;
  } catch {
    return null;
  }
}

export function TimezoneSettings({
  currentTimezone,
}: {
  currentTimezone: string;
}) {
  const utils = trpc.useUtils();
  const [selected, setSelected] = useState(currentTimezone);
  // Re-sync if the saved value changes under us (e.g. another tab saved).
  useEffect(() => setSelected(currentTimezone), [currentTimezone]);

  const [timezones] = useState(supportedTimezones);
  // Make sure the saved value is always selectable, even if the runtime's
  // zone list doesn't include it.
  const options = timezones.includes(currentTimezone)
    ? timezones
    : [currentTimezone, ...timezones];

  const [detected, setDetected] = useState<string | null>(null);
  useEffect(() => setDetected(deviceTimezone()), []);

  const [search, setSearch] = useState("");
  const needle = search.trim().toLowerCase().replaceAll(" ", "_");
  const visible = needle
    ? options.filter(
        (tz) => tz === selected || tz.toLowerCase().includes(needle),
      )
    : options;

  const updateSettings = trpc.trustclaw.updateSettings.useMutation({
    onSuccess: () => {
      showSuccessToast("Timezone saved");
      void utils.trustclaw.getInstance.invalidate();
    },
    onError: trpcToastOnError,
  });

  const hasChanges = selected !== currentTimezone;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Globe className="h-4 w-4" />
          Timezone
        </CardTitle>
        <CardDescription>
          Scheduled tasks and anything time-based run in this timezone, so
          &quot;daily at 8am&quot; means 8am for you.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-2">
        <Label htmlFor="timezone-select">Your timezone</Label>
        <Input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Filter by city or region, e.g. Berlin"
          aria-label="Filter timezones"
          className="w-full sm:w-72"
        />
        <div className="flex flex-col gap-2 sm:flex-row">
          <Select value={selected} onValueChange={setSelected}>
            <SelectTrigger id="timezone-select" className="w-full sm:w-72">
              <SelectValue placeholder="Pick a timezone">
                {selected.replaceAll("_", " ")}
              </SelectValue>
            </SelectTrigger>
            <SelectContent className="max-h-72">
              {visible.map((tz) => (
                <SelectItem key={tz} value={tz}>
                  {tz.replaceAll("_", " ")}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button
            disabled={!hasChanges || updateSettings.isPending}
            onClick={() =>
              void updateSettings.mutateAsync({ timezone: selected })
            }
          >
            {updateSettings.isPending ? (
              <>
                <Spinner className="mr-2" />
                Saving...
              </>
            ) : (
              "Save"
            )}
          </Button>
        </div>
        <UnsavedHint show={hasChanges && !updateSettings.isPending} />
        {detected && detected !== selected && (
          <Button
            type="button"
            variant="link"
            size="sm"
            className="h-11 justify-start px-0 sm:h-8"
            onClick={() => setSelected(detected)}
          >
            Use this device&apos;s timezone ({detected.replaceAll("_", " ")})
          </Button>
        )}
        <p className="text-muted-foreground text-xs">
          New scheduled tasks default to this zone; existing ones keep the zone
          they were created with.
        </p>
      </CardContent>
    </Card>
  );
}
