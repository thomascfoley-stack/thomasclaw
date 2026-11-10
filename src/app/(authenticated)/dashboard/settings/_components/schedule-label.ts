import { formatCronExpression } from "~/lib/cron-format";

const DAY_NAMES = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];

const isInt = (v: string) => /^\d+$/.test(v);

function clock(hour: string, minute: string): string {
  const h = Number(hour);
  const suffix = h >= 12 ? "PM" : "AM";
  const twelve = h % 12 === 0 ? 12 : h % 12;
  return `${twelve}:${minute.padStart(2, "0")} ${suffix}`;
}

function ordinal(n: number): string {
  const tens = n % 100;
  if (tens >= 11 && tens <= 13) return `${n}th`;
  const last = n % 10;
  return `${n}${last === 1 ? "st" : last === 2 ? "nd" : last === 3 ? "rd" : "th"}`;
}

function dayList(field: string): string | null {
  if (field === "1-5") return "weekdays";
  if (field === "0,6" || field === "6,0") return "weekends";
  const names: string[] = [];
  for (const part of field.split(",")) {
    const range = /^(\d)-(\d)$/.exec(part);
    if (range) {
      const from = DAY_NAMES[Number(range[1]) % 7];
      const to = DAY_NAMES[Number(range[2]) % 7];
      if (!from || !to) return null;
      names.push(`${from} to ${to}`);
      continue;
    }
    if (!isInt(part)) return null;
    const name = DAY_NAMES[Number(part) % 7];
    if (!name) return null;
    names.push(name);
  }
  if (names.length === 0) return null;
  if (names.length === 1) return names[0] ?? null;
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

export function describeSchedule(expression: string): string {
  const parts = expression.trim().split(/\s+/);
  if (parts.length !== 5) return expression;
  const [minute = "", hour = "", dayOfMonth = "", month = "", dayOfWeek = ""] =
    parts;
  const everyDay = dayOfMonth === "*" && month === "*" && dayOfWeek === "*";

  const minuteStep = /^\*\/(\d+)$/.exec(minute);
  if (minuteStep && hour === "*" && everyDay) {
    const n = Number(minuteStep[1]);
    return n === 1 ? "Every minute" : `Every ${n} minutes`;
  }
  if (minute === "*" && hour === "*" && everyDay) return "Every minute";

  const hourStep = /^\*\/(\d+)$/.exec(hour);
  if (hourStep && isInt(minute) && everyDay) {
    const n = Number(hourStep[1]);
    return n === 1 ? "Every hour" : `Every ${n} hours`;
  }

  if (!isInt(minute)) return expression;

  if (hour === "*" && everyDay) {
    return minute === "0"
      ? "Every hour"
      : `Every hour at ${Number(minute)} past`;
  }

  const hours = hour.split(",");
  if (!hours.every(isInt)) return formatCronExpression(expression);
  const times = hours.map((h) => clock(h, minute));
  const at =
    times.length === 1
      ? times[0]
      : `${times.slice(0, -1).join(", ")} and ${times[times.length - 1]}`;

  if (everyDay) return `Every day at ${at}`;

  if (dayOfMonth === "*" && month === "*") {
    const days = dayList(dayOfWeek);
    if (!days) return expression;
    return days === "weekdays" || days === "weekends"
      ? `On ${days} at ${at}`
      : `Every ${days} at ${at}`;
  }

  if (isInt(dayOfMonth) && month === "*" && dayOfWeek === "*") {
    return `On the ${ordinal(Number(dayOfMonth))} of every month at ${at}`;
  }

  return expression;
}
