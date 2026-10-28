import { Cron } from "croner";

// The first fire after `from` (default: now).
export function computeNextRunAt(
  expression: string,
  timezone: string,
  from?: Date,
): Date {
  const cron = new Cron(expression, { timezone });
  const next = cron.nextRun(from);
  if (!next) {
    throw new Error("Invalid cron expression or no future runs");
  }
  return next;
}

export function computeNextRunSafe(
  expression: string,
  timezone: string,
  from?: Date,
): Date | null {
  try {
    return computeNextRunAt(expression, timezone, from);
  } catch {
    return null;
  }
}

export function validateCronExpression(expression: string): boolean {
  try {
    new Cron(expression);
    return true;
  } catch {
    return false;
  }
}
