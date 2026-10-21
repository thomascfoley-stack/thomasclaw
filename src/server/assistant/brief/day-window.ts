import "server-only";
import moment from "moment-timezone";
import { db } from "~/server/clients/db";

// The caller's local calendar day, from the saved timezone (UTC when it is
// missing or unknown). DST-correct because the bounds are built in the zone.
export async function localDayWindow(userId: string): Promise<{
  now: moment.Moment;
  timezone: string;
  start: moment.Moment;
  end: moment.Moment;
}> {
  const now = moment();
  const user = await db.user.findUnique({
    where: { id: userId },
    select: { timezone: true },
  });
  const timezone =
    user?.timezone && moment.tz.zone(user.timezone) ? user.timezone : "UTC";
  const start = now.clone().tz(timezone).startOf("day");
  const end = start.clone().add(1, "day");
  return { now, timezone, start, end };
}
