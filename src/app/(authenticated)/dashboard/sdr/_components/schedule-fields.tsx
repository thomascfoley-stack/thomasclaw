"use client";

import type { Control } from "react-hook-form";
import { useWatch } from "react-hook-form";
import {
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "~/components/ui/form";
import { Input } from "~/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "~/components/ui/select";
import {
  buildCron,
  describeCron,
  isValidCron,
  SCHEDULE_EVERY,
} from "~/server/sdr/cron-schedule";
import { toSpec, type LaneSettingsFormValues } from "./lane-settings.schema";

const HOURS = Array.from({ length: 24 }, (_, h) => h);

function hourLabel(h: number): string {
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12} ${h < 12 ? "AM" : "PM"}`;
}

// The schedule editor: a window (every N minutes between two hours) or one
// time a day, on weekdays or every day, in Pacific time. "Cron" lets a
// schedule outside those shapes be typed by hand; the preview says what the
// lane will do either way.
export function ScheduleFields({
  control,
}: {
  control: Control<LaneSettingsFormValues>;
}) {
  const mode = useWatch({ control, name: "scheduleMode" });
  const schedule = useWatch({ control, name: "schedule" });
  const cron = useWatch({ control, name: "cron" });
  const preview =
    mode === "cron"
      ? isValidCron(cron)
        ? describeCron(cron)
        : "Not a valid five-field cron yet."
      : describeCron(buildCron(toSpec(schedule)));

  return (
    <div className="space-y-3">
      <FormField
        control={control}
        name="scheduleMode"
        render={({ field }) => (
          <FormItem>
            <FormLabel>Schedule</FormLabel>
            <Select value={field.value} onValueChange={field.onChange}>
              <FormControl>
                <SelectTrigger className="min-h-11 sm:min-h-9">
                  <SelectValue />
                </SelectTrigger>
              </FormControl>
              <SelectContent>
                <SelectItem value="editor">Pick days and hours</SelectItem>
                <SelectItem value="cron">Type a cron</SelectItem>
              </SelectContent>
            </Select>
          </FormItem>
        )}
      />
      {mode === "cron" ? (
        <FormField
          control={control}
          name="cron"
          render={({ field }) => (
            <FormItem>
              <FormLabel>Cron, Pacific time</FormLabel>
              <FormControl>
                <Input
                  {...field}
                  className="min-h-11 font-mono text-xs sm:min-h-9"
                  placeholder="10,40 6-8 * * 1-5"
                />
              </FormControl>
              <FormDescription>minute hour day month weekday</FormDescription>
              <FormMessage />
            </FormItem>
          )}
        />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3">
            <FormField
              control={control}
              name="schedule.days"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Days</FormLabel>
                  <Select value={field.value} onValueChange={field.onChange}>
                    <FormControl>
                      <SelectTrigger className="min-h-11 sm:min-h-9">
                        <SelectValue />
                      </SelectTrigger>
                    </FormControl>
                    <SelectContent>
                      <SelectItem value="weekdays">Weekdays</SelectItem>
                      <SelectItem value="daily">Every day</SelectItem>
                    </SelectContent>
                  </Select>
                </FormItem>
              )}
            />
            <FormField
              control={control}
              name="schedule.kind"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Runs</FormLabel>
                  <Select value={field.value} onValueChange={field.onChange}>
                    <FormControl>
                      <SelectTrigger className="min-h-11 sm:min-h-9">
                        <SelectValue />
                      </SelectTrigger>
                    </FormControl>
                    <SelectContent>
                      <SelectItem value="window">Through a window</SelectItem>
                      <SelectItem value="once">Once a day</SelectItem>
                    </SelectContent>
                  </Select>
                </FormItem>
              )}
            />
          </div>
          {schedule.kind === "window" ? (
            <div className="grid grid-cols-2 gap-3">
              <FormField
                control={control}
                name="schedule.startHour"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>From</FormLabel>
                    <Select
                      value={String(field.value)}
                      onValueChange={(v) => field.onChange(Number(v))}
                    >
                      <FormControl>
                        <SelectTrigger className="min-h-11 sm:min-h-9">
                          <SelectValue />
                        </SelectTrigger>
                      </FormControl>
                      <SelectContent>
                        {HOURS.map((h) => (
                          <SelectItem key={h} value={String(h)}>
                            {hourLabel(h)}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </FormItem>
                )}
              />
              <FormField
                control={control}
                name="schedule.endHour"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Last hour</FormLabel>
                    <Select
                      value={String(field.value)}
                      onValueChange={(v) => field.onChange(Number(v))}
                    >
                      <FormControl>
                        <SelectTrigger className="min-h-11 sm:min-h-9">
                          <SelectValue />
                        </SelectTrigger>
                      </FormControl>
                      <SelectContent>
                        {HOURS.map((h) => (
                          <SelectItem key={h} value={String(h)}>
                            {hourLabel(h)}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </FormItem>
                )}
              />
              <FormField
                control={control}
                name="schedule.everyMinutes"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Every</FormLabel>
                    <Select
                      value={String(field.value)}
                      onValueChange={(v) => field.onChange(Number(v))}
                    >
                      <FormControl>
                        <SelectTrigger className="min-h-11 sm:min-h-9">
                          <SelectValue />
                        </SelectTrigger>
                      </FormControl>
                      <SelectContent>
                        {SCHEDULE_EVERY.map((m) => (
                          <SelectItem key={m} value={String(m)}>
                            {m === 60 ? "hour" : `${m} min`}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </FormItem>
                )}
              />
              <FormField
                control={control}
                name="schedule.minuteOffset"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Starting at minute</FormLabel>
                    <FormControl>
                      <Input
                        type="number"
                        inputMode="numeric"
                        min={0}
                        max={59}
                        className="min-h-11 sm:min-h-9"
                        value={field.value}
                        onChange={(e) => field.onChange(Number(e.target.value))}
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-3">
              <FormField
                control={control}
                name="schedule.hour"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>At</FormLabel>
                    <Select
                      value={String(field.value)}
                      onValueChange={(v) => field.onChange(Number(v))}
                    >
                      <FormControl>
                        <SelectTrigger className="min-h-11 sm:min-h-9">
                          <SelectValue />
                        </SelectTrigger>
                      </FormControl>
                      <SelectContent>
                        {HOURS.map((h) => (
                          <SelectItem key={h} value={String(h)}>
                            {hourLabel(h)}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </FormItem>
                )}
              />
              <FormField
                control={control}
                name="schedule.minute"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Minute</FormLabel>
                    <FormControl>
                      <Input
                        type="number"
                        inputMode="numeric"
                        min={0}
                        max={59}
                        className="min-h-11 sm:min-h-9"
                        value={field.value}
                        onChange={(e) => field.onChange(Number(e.target.value))}
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </div>
          )}
        </>
      )}
      <p className="text-muted-foreground text-xs">{preview}</p>
    </div>
  );
}
