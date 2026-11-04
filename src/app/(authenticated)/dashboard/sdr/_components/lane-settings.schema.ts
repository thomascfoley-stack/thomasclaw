import { z } from "zod";
import { updateLaneInput } from "~/server/api/routers/sdr/updateLane.schema";
import {
  buildCron,
  isValidCron,
  parseCron,
  SCHEDULE_DAYS,
  type ScheduleSpec,
} from "~/server/sdr/cron-schedule";

// The lane settings form: the server's per-lane fields with the schedule
// expanded into the editor's shape (flat, so every field has a stable path;
// toSpec picks the shape on submit). An empty number means "the code
// default" and is sent as null.

export const scheduleFormSchema = z.object({
  kind: z.enum(["window", "once"]),
  days: z.enum(SCHEDULE_DAYS),
  startHour: z.number().int().min(0).max(23),
  endHour: z.number().int().min(0).max(23),
  everyMinutes: z.union([
    z.literal(15),
    z.literal(20),
    z.literal(30),
    z.literal(60),
  ]),
  minuteOffset: z.number().int().min(0).max(59),
  hour: z.number().int().min(0).max(23),
  minute: z.number().int().min(0).max(59),
});
export type ScheduleFormValues = z.infer<typeof scheduleFormSchema>;

const numbers = updateLaneInput.pick({
  catchUpMinutes: true,
  perRun: true,
  perDay: true,
  cooldownDays: true,
  maxScreened: true,
  lookbackDays: true,
  autoPauseAfter: true,
});

export const laneSettingsFormSchema = z.object({
  scheduleMode: z.enum(["editor", "cron"]),
  schedule: scheduleFormSchema,
  cron: z.string().trim().max(60),
  tokenBudget: updateLaneInput.shape.tokenBudget.unwrap(),
  titlesPrimary: z.string().max(5_000),
  titlesSecondary: z.string().max(5_000),
  catchUpMinutes: numbers.shape.catchUpMinutes.unwrap(),
  perRun: numbers.shape.perRun.unwrap(),
  perDay: numbers.shape.perDay.unwrap(),
  cooldownDays: numbers.shape.cooldownDays.unwrap(),
  maxScreened: numbers.shape.maxScreened.unwrap(),
  lookbackDays: numbers.shape.lookbackDays.unwrap(),
  autoPauseAfter: numbers.shape.autoPauseAfter.unwrap(),
});
export type LaneSettingsFormValues = z.infer<typeof laneSettingsFormSchema>;

export const DEFAULT_SCHEDULE: ScheduleFormValues = {
  kind: "window",
  days: "weekdays",
  startHour: 6,
  endHour: 8,
  everyMinutes: 30,
  minuteOffset: 0,
  hour: 9,
  minute: 45,
};

export function toSpec(s: ScheduleFormValues): ScheduleSpec {
  return s.kind === "once"
    ? { kind: "once", days: s.days, hour: s.hour, minute: s.minute }
    : {
        kind: "window",
        days: s.days,
        startHour: s.startHour,
        endHour: s.endHour,
        everyMinutes: s.everyMinutes,
        minuteOffset: s.minuteOffset,
      };
}

// The cron a form submits: the editor's shape, or the typed cron when it is
// valid; null means "back to the lane's default".
export function cronFromForm(
  values: Pick<LaneSettingsFormValues, "scheduleMode" | "schedule" | "cron">,
  defaultCron: string,
): string | null {
  const cron =
    values.scheduleMode === "cron"
      ? values.cron
      : buildCron(toSpec(values.schedule));
  if (!cron || !isValidCron(cron)) return null;
  return cron === defaultCron ? null : cron;
}

export function formScheduleOf(cron: string): {
  scheduleMode: "editor" | "cron";
  schedule: ScheduleFormValues;
} {
  const parsed = parseCron(cron);
  if (!parsed) return { scheduleMode: "cron", schedule: DEFAULT_SCHEDULE };
  return {
    scheduleMode: "editor",
    schedule:
      parsed.kind === "once"
        ? {
            ...DEFAULT_SCHEDULE,
            kind: "once",
            days: parsed.days,
            hour: parsed.hour,
            minute: parsed.minute,
          }
        : { ...DEFAULT_SCHEDULE, ...parsed },
  };
}
