// dayjs (not moment): this module is imported by client components, and
// moment here would drag ~70KB gzipped into their bundles.
import dayjs from "~/lib/dayjs";

const DAY_NAMES = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];

const isPlain = (value: string) => /^\d+$/.test(value);

function clock(hour: string, minute: string): string {
  const h = Number(hour);
  const suffix = h < 12 ? "AM" : "PM";
  return `${h % 12 === 0 ? 12 : h % 12}:${minute.padStart(2, "0")} ${suffix}`;
}

// "1-5" -> Weekdays, "0,6" -> Weekends, "1" -> Every Monday,
// "1,3,5" -> Mon, Wed, Fri. Null for anything else.
function dayPhrase(dayOfWeek: string): string | null {
  if (dayOfWeek === "1-5") return "Weekdays";
  if (dayOfWeek === "0,6" || dayOfWeek === "6,0") return "Weekends";
  const days = dayOfWeek.split(",");
  if (!days.every((d) => isPlain(d) && Number(d) <= 7)) return null;
  const names = days.map((d) => DAY_NAMES[Number(d) % 7] ?? d);
  if (names.length === 1) return `Every ${names[0]}`;
  return names.map((name) => name.slice(0, 3)).join(", ");
}

// "8 AM", or "8:30 AM" off the hour.
function shortClock(hour: number, minute: string): string {
  const suffix = hour < 12 ? "AM" : "PM";
  const h = hour % 12 === 0 ? 12 : hour % 12;
  return Number(minute) === 0
    ? `${h} ${suffix}`
    : `${h}:${minute.padStart(2, "0")} ${suffix}`;
}

// "Weekdays" -> ", weekdays"; "Every Monday" -> ", on Monday".
function daySuffix(dayOfWeek: string): string | null {
  if (dayOfWeek === "*") return "";
  const days = dayPhrase(dayOfWeek);
  if (!days) return null;
  if (days === "Weekdays" || days === "Weekends") {
    return `, ${days.toLowerCase()}`;
  }
  return `, on ${days.replace(/^Every /, "")}`;
}

// An hour window ("8-17", "8-17/2") or step ("*/6") on some days: "Every 2
// hours, 8 AM to 4 PM, weekdays". A window that fires once a day reads as a
// plain time. Null for anything else.
function hourWindowPhrase(
  minute: string,
  hour: string,
  dayOfWeek: string,
): string | null {
  const suffix = daySuffix(dayOfWeek);
  if (suffix === null) return null;
  const step = /^\*\/(\d+)$/.exec(hour);
  if (step) {
    if (minute !== "0") return null;
    const every = Number(step[1]);
    return `${every === 1 ? "Every hour" : `Every ${every} hours`}${suffix}`;
  }
  const window = /^(\d+)-(\d+)(?:\/(\d+))?$/.exec(hour);
  if (!window) return null;
  const from = Number(window[1]);
  const to = Number(window[2]);
  const every = Number(window[3] ?? "1");
  if (from > to || to > 23 || every < 1) return null;
  const hours: number[] = [];
  for (let h = from; h <= to; h += every) hours.push(h);
  const first = hours[0];
  const last = hours[hours.length - 1];
  if (first === undefined || last === undefined) return null;
  if (hours.length === 1) {
    return formatCronExpression(`${minute} ${first} * * ${dayOfWeek}`);
  }
  const cadence = every === 1 ? "Every hour" : `Every ${every} hours`;
  return `${cadence}, ${shortClock(first, minute)} to ${shortClock(last, minute)}${suffix}`;
}

// Human-readable rendering of a 5-field cron expression. Falls back to the
// raw expression for patterns it doesn't special-case.
export function formatCronExpression(expression: string): string {
  const parts = expression.trim().split(/\s+/);
  if (parts.length !== 5) return expression;

  const minute = parts[0] ?? "0";
  const hour = parts[1] ?? "*";
  const dayOfMonth = parts[2] ?? "*";
  const month = parts[3] ?? "*";
  const dayOfWeek = parts[4] ?? "*";
  const everyDay = dayOfMonth === "*" && month === "*" && dayOfWeek === "*";

  const minuteStep = /^\*\/(\d+)$/.exec(minute);
  if (minuteStep && hour === "*" && everyDay) {
    return minuteStep[1] === "1"
      ? "Every minute"
      : `Every ${minuteStep[1]} minutes`;
  }
  const hourStep = /^\*\/(\d+)$/.exec(hour);
  if (hourStep && minute === "0" && everyDay) {
    return hourStep[1] === "1" ? "Every hour" : `Every ${hourStep[1]} hours`;
  }

  // Only plain-integer minute fields can be phrased in English, and hours
  // that are plain, "*", or a window or step (an agent's heartbeat). Other
  // range and list syntax would render as garbage, so fall back to the raw
  // expression for those.
  if (!isPlain(minute)) return expression;
  if (hour !== "*" && !isPlain(hour)) {
    if (dayOfMonth !== "*" || month !== "*") return expression;
    return hourWindowPhrase(minute, hour, dayOfWeek) ?? expression;
  }

  if (everyDay) {
    if (minute === "0" && hour === "*") return "Every hour";
    if (hour === "*") return `Every hour at :${minute.padStart(2, "0")}`;
    return `Daily at ${clock(hour, minute)}`;
  }

  if (
    dayOfWeek !== "*" &&
    dayOfMonth === "*" &&
    month === "*" &&
    hour !== "*"
  ) {
    const days = dayPhrase(dayOfWeek);
    if (days) return `${days} at ${clock(hour, minute)}`;
  }

  return expression;
}

export function formatCronDate(date: Date | string | null): string {
  if (!date) return "-";
  return dayjs(date).format("MMM D, h:mm A");
}
