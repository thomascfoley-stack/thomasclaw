import { Badge } from "~/components/ui/badge";
import { cn } from "~/lib/utils";
import type { CategoryColor } from "~/server/radar/categories";

// A category's colour is one of the chart tokens so it reads in both themes.
const COLOR_CLASS: Record<CategoryColor, string> = {
  "chart-1": "border-chart-1/40 bg-chart-1/15",
  "chart-2": "border-chart-2/40 bg-chart-2/15",
  "chart-3": "border-chart-3/40 bg-chart-3/15",
  "chart-4": "border-chart-4/40 bg-chart-4/15",
  "chart-5": "border-chart-5/40 bg-chart-5/15",
};

export function categoryColorClass(color: CategoryColor | null): string {
  return color ? COLOR_CLASS[color] : "";
}

export function CategoryChip({
  label,
  color,
  className,
}: {
  label: string;
  color: CategoryColor | null;
  className?: string;
}) {
  return (
    <Badge
      variant="outline"
      className={cn("text-foreground font-normal", categoryColorClass(color), className)}
    >
      {label}
    </Badge>
  );
}
