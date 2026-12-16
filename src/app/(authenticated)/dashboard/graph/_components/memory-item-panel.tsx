import { formatCount, isItem, otherEnd } from "./graph-model";
import type { GraphIndex, GraphNode } from "./graph-model";
import { MemoryEntityMentions } from "./memory-entity-mentions";
import { MemoryNodeHeader } from "./memory-node-header";

// What a dot of the built-in graph stands for: the memory or file itself, or
// the ones it links; then the words, buckets, agents and chats around it.
export function MemoryItemPanel({
  node,
  index,
  dotClassOf,
  bucketLabels,
  onPick,
  onClose,
}: {
  node: GraphNode;
  index: GraphIndex;
  dotClassOf: (node: GraphNode) => string;
  bucketLabels: Map<string, string>;
  onPick: (id: string) => void;
  onClose: () => void;
}) {
  const links = (index.edgesOf.get(node.id) ?? []).flatMap((edge) => {
    const other = index.byId.get(otherEnd(edge, node.id));
    return other && !isItem(other) ? [other] : [];
  });

  return (
    <div className="space-y-6">
      <MemoryNodeHeader
        node={node}
        dotClass={dotClassOf(node)}
        onClose={onClose}
      />

      <section className="space-y-2">
        <h3 className="text-muted-foreground text-xs font-medium">
          {isItem(node) ? "Saved" : "Memories and files"}
        </h3>
        <MemoryEntityMentions
          node={node}
          builtIn
          bucketLabels={bucketLabels}
          scope={{ kind: "me" }}
        />
      </section>

      {links.length > 0 && (
        <section className="space-y-2">
          <h3 className="text-muted-foreground text-xs font-medium">
            Links ({formatCount(links.length)})
          </h3>
          <ul className="divide-border divide-y">
            {links.map((other) => (
              <li key={other.id}>
                <button
                  type="button"
                  onClick={() => onPick(other.id)}
                  className="hover:text-primary flex min-h-11 w-full min-w-0 items-center gap-2 text-left text-sm"
                >
                  <span
                    className={`size-2 shrink-0 rounded-full ${dotClassOf(other)}`}
                    aria-hidden="true"
                  />
                  <span className="min-w-0 flex-1 truncate font-medium">
                    {other.label}
                  </span>
                  <span className="text-muted-foreground shrink-0 text-xs capitalize">
                    {other.type}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
