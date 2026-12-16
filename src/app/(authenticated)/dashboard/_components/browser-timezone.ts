// The zone this browser's clock runs on, such as "America/Los_Angeles", or
// null when it is UTC anyway or the browser won't say.
export function browserTimezone(): string | null {
  try {
    const { timeZone } = Intl.DateTimeFormat().resolvedOptions();
    return timeZone && timeZone !== "UTC" ? timeZone : null;
  } catch {
    return null;
  }
}
