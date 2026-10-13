import { Card, CardContent } from "~/components/ui/card";

export function KpiTile({
  label,
  value,
  caption,
}: {
  label: string;
  value: number;
  caption: string;
}) {
  return (
    <Card className="gap-0 py-4">
      <CardContent className="space-y-1 px-4">
        <p className="text-muted-foreground truncate text-xs font-medium tracking-wide uppercase">
          {label}
        </p>
        <p className="text-2xl font-semibold tabular-nums md:text-3xl">
          {value}
        </p>
        <p className="text-muted-foreground line-clamp-2 text-xs">{caption}</p>
      </CardContent>
    </Card>
  );
}
