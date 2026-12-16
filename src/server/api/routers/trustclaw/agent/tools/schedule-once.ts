import moment from "moment-timezone";
import { isOneTime } from "~/lib/cron-format";
import { computeNextRunSafe } from "./cron-utils";

// What a one-time task is stored under: its local date and time in the
// task's timezone (see isOneTime). Takes a time with an offset too. Null
// when it isn't a date with a time.
export function oneTimeExpression(at: string, timezone: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/.test(at.trim())) return null;
  const when = moment.tz(at.trim(), moment.ISO_8601, true, timezone);
  return when.isValid() ? when.format("YYYY-MM-DDTHH:mm:ss") : null;
}

// A one-time task whose moment is behind it: it can't be turned back on.
export function isOver(expression: string, timezone: string): boolean {
  return isOneTime(expression) && !computeNextRunSafe(expression, timezone);
}
