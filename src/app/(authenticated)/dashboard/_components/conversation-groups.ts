import dayjs from "~/lib/dayjs";

// Sidebar section for a chat, by when it was last active.
export function conversationGroup(
  lastMessageAt: Date | string,
  now: Date = new Date(),
): string {
  const days = dayjs(now)
    .startOf("day")
    .diff(dayjs(lastMessageAt).startOf("day"), "day");
  if (days <= 0) return "Today";
  if (days === 1) return "Yesterday";
  if (days < 7) return "This week";
  if (days < 30) return "This month";
  return "Older";
}
