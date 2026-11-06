import dayjs from "~/lib/dayjs";

export interface DateGroup<T> {
  label: string;
  items: T[];
}

// Newest-first items into Today / Yesterday / This week / This month /
// Earlier, keeping their order, so a long list reads as a timeline.
export function groupByDate<T>(
  items: T[],
  dateOf: (item: T) => Date | null,
  now: Date = dayjs().toDate(),
): DateGroup<T>[] {
  const today = dayjs(now).startOf("day");
  const labelFor = (date: Date | null): string => {
    if (!date) return "Undated";
    const d = dayjs(date);
    if (!d.isBefore(today)) return "Today";
    if (!d.isBefore(today.subtract(1, "day"))) return "Yesterday";
    if (!d.isBefore(today.subtract(6, "day"))) return "This week";
    if (!d.isBefore(today.subtract(29, "day"))) return "This month";
    return "Earlier";
  };

  const groups: DateGroup<T>[] = [];
  for (const item of items) {
    const label = labelFor(dateOf(item));
    const last = groups[groups.length - 1];
    if (last?.label === label) last.items.push(item);
    else groups.push({ label, items: [item] });
  }
  return groups;
}
