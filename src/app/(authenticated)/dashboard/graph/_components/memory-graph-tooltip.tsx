import type { GraphNode } from "./graph-model";
import { SOURCE_META } from "./memory-sources";

// What hovering an entity shows: its name in full, kind and where it came from.
export function MemoryGraphTooltip({
  node,
  x,
  y,
  dotClass,
  builtIn,
}: {
  node: GraphNode;
  x: number;
  y: number;
  dotClass: string;
  builtIn: boolean;
}) {
  return (
    <div
      className="bg-popover text-popover-foreground border-border pointer-events-none absolute z-20 w-max max-w-64 rounded-lg border px-3 py-2 shadow-md"
      style={{ left: x + 14, top: y + 14 }}
      role="status"
    >
      <p className="text-sm font-medium break-words">{node.label}</p>
      <p className="text-muted-foreground mt-0.5 flex items-center gap-1.5 text-xs capitalize">
        <span className={`size-2 shrink-0 rounded-full ${dotClass}`} />
        {node.type}
        <span aria-hidden="true">·</span>
        <span className="normal-case">
          {node.degree} {node.degree === 1 ? "link" : "links"}
          {!builtIn &&
            `, ${node.weight} ${node.weight === 1 ? "mention" : "mentions"}`}
        </span>
      </p>
      <div className="mt-1.5 flex flex-wrap gap-1.5">
        {node.sources.slice(0, 4).map((s) => {
          const { label, icon: Icon } = SOURCE_META[s.kind];
          return (
            <span
              key={s.kind}
              className="text-muted-foreground inline-flex items-center gap-1 text-xs"
            >
              <Icon className="size-3" aria-hidden="true" />
              {label}
            </span>
          );
        })}
      </div>
    </div>
  );
}
