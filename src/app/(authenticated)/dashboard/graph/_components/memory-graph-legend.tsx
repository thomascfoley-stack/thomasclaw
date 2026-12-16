import { formatCount } from "./graph-model";

// Bottom-left key: what the colours mean and how much of the graph is drawn.
export function MemoryGraphLegend({
  entries,
  shown,
  total,
  links,
  truncated,
  builtIn,
}: {
  entries: Array<{ type: string; dotClass: string }>;
  shown: number;
  total: number;
  links: number;
  truncated: boolean;
  builtIn: boolean;
}) {
  return (
    <div className="bg-background/90 border-border pointer-events-auto max-w-[calc(100vw-6rem)] space-y-1.5 rounded-lg border px-2.5 py-1.5 shadow-sm backdrop-blur sm:px-3 sm:py-2">
      <ul className="hidden flex-wrap gap-x-3 gap-y-1 sm:flex">
        {entries.map((e) => (
          <li
            key={e.type}
            className="text-muted-foreground flex items-center gap-1.5 text-xs capitalize"
          >
            <span
              className={`size-2 rounded-full ${e.dotClass}`}
              aria-hidden="true"
            />
            {e.type}
          </li>
        ))}
      </ul>
      <p className="text-muted-foreground text-xs tabular-nums">
        {formatCount(shown)} of {formatCount(total)}{" "}
        {builtIn ? "shown" : "entities"} · {formatCount(links)}{" "}
        {links === 1 ? "link" : "links"}
        {truncated &&
          (builtIn ? " · newest memories and files" : " · newest links only")}
      </p>
    </div>
  );
}
