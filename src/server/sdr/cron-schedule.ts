import { Cron } from "croner";
import { z } from "zod";

// Pure: the schedule a lane runs on, as the command center edits it and as
// QStash receives it. The editor builds one of two shapes, a window (every
// N minutes between two hours) or one time a day, on weekdays or every day;
// each becomes a five-field cron in Pacific time. A cron typed by hand that
// fits neither shape still works: it is shown as it is.

export const SCHEDULE_DAYS = ["weekdays", "daily"] as const;
export type ScheduleDays = (typeof SCHEDULE_DAYS)[number];
export const SCHEDULE_EVERY = [15, 20, 30, 60] as const;

export const scheduleSpecSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("window"),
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
  }),
  z.object({
    kind: z.literal("once"),
    days: z.enum(SCHEDULE_DAYS),
    hour: z.number().int().min(0).max(23),
    minute: z.number().int().min(0).max(59),
  }),
]);
export type ScheduleSpec = z.infer<typeof scheduleSpecSchema>;

const DAYS_FIELD: Record<ScheduleDays, string> = {
  weekdays: "1-5",
  daily: "*",
};

function minutesOf(spec: Extract<ScheduleSpec, { kind: "window" }>): number[] {
  const offset = spec.minuteOffset % spec.everyMinutes;
  const out: number[] = [];
  for (let m = offset; m < 60; m += spec.everyMinutes) out.push(m);
  return out;
}

export function buildCron(spec: ScheduleSpec): string {
  if (spec.kind === "once") {
    return `${spec.minute} ${spec.hour} * * ${DAYS_FIELD[spec.days]}`;
  }
  const start = Math.min(spec.startHour, spec.endHour);
  const end = Math.max(spec.startHour, spec.endHour);
  const hours = start === end ? `${start}` : `${start}-${end}`;
  return `${minutesOf(spec).join(",")} ${hours} * * ${DAYS_FIELD[spec.days]}`;
}

// Five fields, accepted by croner. Seconds, names and macros are refused so
// what QStash runs is exactly what the page shows.
export function isValidCron(cron: string): boolean {
  const fields = cron.trim().split(/\s+/);
  if (fields.length !== 5) return false;
  if (!/^[\d*,\-/]+$/.test(fields.join(""))) return false;
  try {
    new Cron(cron, { timezone: "UTC" });
    return true;
  } catch {
    return false;
  }
}

function parseDays(field: string): ScheduleDays | null {
  if (field === "1-5") return "weekdays";
  if (field === "*") return "daily";
  return null;
}

// The spec a cron came from, when it is one buildCron can make.
export function parseCron(cron: string): ScheduleSpec | null {
  const fields = cron.trim().split(/\s+/);
  if (fields.length !== 5) return null;
  const [minuteField, hourField, dom, month, dow] = fields as [
    string,
    string,
    string,
    string,
    string,
  ];
  if (dom !== "*" || month !== "*") return null;
  const days = parseDays(dow);
  if (!days) return null;
  const minutes = minuteField.split(",").map(Number);
  if (minutes.some((m) => !Number.isInteger(m) || m < 0 || m > 59)) return null;
  const hourMatch = /^(\d{1,2})(?:-(\d{1,2}))?$/.exec(hourField);
  if (!hourMatch) return null;
  const startHour = Number(hourMatch[1]);
  const endHour = hourMatch[2] === undefined ? startHour : Number(hourMatch[2]);
  if (startHour > 23 || endHour > 23 || endHour < startHour) return null;
  if (minutes.length === 1 && startHour === endHour) {
    return { kind: "once", days, hour: startHour, minute: minutes[0]! };
  }
  const sorted = [...minutes].sort((a, b) => a - b);
  const every = sorted.length === 1 ? 60 : sorted[1]! - sorted[0]!;
  if (!(SCHEDULE_EVERY as readonly number[]).includes(every)) return null;
  const expected = minutesOf({
    kind: "window",
    days,
    startHour,
    endHour,
    everyMinutes: every as (typeof SCHEDULE_EVERY)[number],
    minuteOffset: sorted[0]!,
  });
  if (expected.join(",") !== sorted.join(",")) return null;
  return {
    kind: "window",
    days,
    startHour,
    endHour,
    everyMinutes: every as (typeof SCHEDULE_EVERY)[number],
    minuteOffset: sorted[0]!,
  };
}

function clock(hour: number, minute: number): string {
  const h12 = hour % 12 === 0 ? 12 : hour % 12;
  return `${h12}:${String(minute).padStart(2, "0")} ${hour < 12 ? "AM" : "PM"}`;
}

// "Weekdays every 30 min, 6:10 to 8:40 AM PT", "Weekdays 9:45 AM PT", or the
// raw cron when it is not one of the editor's shapes.
export function describeCron(cron: string): string {
  const spec = parseCron(cron);
  if (!spec) return `${cron} (PT)`;
  const days = spec.days === "weekdays" ? "Weekdays" : "Every day";
  if (spec.kind === "once")
    return `${days} ${clock(spec.hour, spec.minute)} PT`;
  const minutes = minutesOf(spec);
  const first = clock(spec.startHour, minutes[0]!);
  const last = clock(spec.endHour, minutes[minutes.length - 1]!);
  const cadence =
    spec.everyMinutes === 60 ? "hourly" : `every ${spec.everyMinutes} min`;
  const firstAmPm = first.slice(-2);
  const lastAmPm = last.slice(-2);
  const range =
    firstAmPm === lastAmPm
      ? `${first.slice(0, -3)} to ${last}`
      : `${first} to ${last}`;
  return `${days} ${cadence}, ${range} PT`;
}
