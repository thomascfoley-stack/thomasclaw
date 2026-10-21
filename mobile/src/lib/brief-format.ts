// Brief times are shown in the timezone the server built the brief for (the
// user's saved one), not the phone's, so web and phone agree.

function formatter(timezone: string, options: Intl.DateTimeFormatOptions) {
  try {
    return new Intl.DateTimeFormat(undefined, {
      ...options,
      timeZone: timezone,
    });
  } catch {
    return new Intl.DateTimeFormat(undefined, { ...options, timeZone: "UTC" });
  }
}

export function meetingTimeLabel(
  meeting: { start: string; end: string; allDay: boolean },
  timezone: string,
): string {
  if (meeting.allDay) return "All day";
  const time = formatter(timezone, { hour: "numeric", minute: "2-digit" });
  const start = new Date(meeting.start);
  const end = new Date(meeting.end);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
    return `${meeting.start} – ${meeting.end}`;
  }
  return `${time.format(start)} – ${time.format(end)}`;
}

export function briefDayLabel(windowStart: string, timezone: string): string {
  const date = new Date(windowStart);
  if (Number.isNaN(date.getTime())) return windowStart;
  return formatter(timezone, {
    weekday: "long",
    month: "short",
    day: "numeric",
  }).format(date);
}

// Source links the brief carries, opened in the browser only when they point
// where the server says they do (it builds them for Gmail and Calendar).
const SOURCE_HOSTS = new Set(["mail.google.com", "calendar.google.com"]);

export function openableSourceUrl(url: string | null): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" &&
      SOURCE_HOSTS.has(parsed.hostname) &&
      !parsed.username &&
      !parsed.password
      ? parsed.href
      : null;
  } catch {
    return null;
  }
}
