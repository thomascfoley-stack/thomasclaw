interface StatTileProps {
  label: string;
  value: string;
  note: string;
}

// One number with its label and a short note, in a scorecard grid.
export function StatTile({ label, value, note }: StatTileProps) {
  return (
    <div className="border-border min-w-0 rounded-lg border p-2.5">
      <p className="text-muted-foreground truncate text-xs">{label}</p>
      <p className="text-base font-semibold tabular-nums">{value}</p>
      <p className="text-muted-foreground truncate text-xs">{note}</p>
    </div>
  );
}
