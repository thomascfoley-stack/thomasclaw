import { formatMs, plural } from "./lab-format";
import { LabPassage } from "./lab-passage";
import { LabPaths } from "./lab-paths";
import { LabTrace } from "./lab-trace";

type Step = { from: string; predicate: string; to: string };
interface Side {
  passages: Array<{
    id: string;
    title: string | null;
    text: string;
    shared: boolean;
  }>;
  paths: Step[][];
  entities: string[];
  latencyMs: number;
}

// One question answered both ways, side by side: what the graph returned and
// followed, and what vector search alone returned.
export function LabResult({ graph, vector }: { graph: Side; vector: Side }) {
  const columns = [
    {
      key: "graph",
      title: "Graph retrieval",
      side: graph,
      onlyLabel: "Only the graph",
      dotClass: "bg-chart-2",
      note:
        graph.paths.length > 0
          ? `Followed ${plural(graph.paths.length, "path")} across ${plural(graph.entities.length, "entity", "entities")}`
          : "No paths for this question",
    },
    {
      key: "vector",
      title: "Vector only",
      side: vector,
      onlyLabel: "Only vector",
      dotClass: "bg-chart-4",
      note: "Nearest passages by meaning, nothing followed",
    },
  ];

  return (
    <div className="space-y-6">
      <LabTrace
        paths={graph.paths}
        graphPassages={graph.passages.length}
        vectorPassages={vector.passages}
      />
      <div className="grid gap-6 md:grid-cols-2">
        {columns.map(({ key, title, side, onlyLabel, dotClass, note }) => (
          <section key={key} aria-label={title} className="min-w-0 space-y-3">
            <header className="space-y-0.5">
              <div className="flex items-baseline justify-between gap-2">
                <h3 className="text-foreground flex items-center gap-2 text-sm font-medium">
                  <span className={`size-2 rounded-full ${dotClass}`} />
                  {title}
                </h3>
                <span className="text-muted-foreground text-xs tabular-nums">
                  {plural(side.passages.length, "passage")} ·{" "}
                  {formatMs(side.latencyMs)}
                </span>
              </div>
              <p className="text-muted-foreground text-xs">{note}</p>
            </header>
            <LabPaths paths={side.paths} />
            {side.passages.length === 0 ? (
              <p className="text-muted-foreground border-border rounded-md border border-dashed px-3 py-6 text-center text-xs">
                Nothing came back.
              </p>
            ) : (
              <ol className="space-y-2">
                {side.passages.map((passage, i) => (
                  <LabPassage
                    key={passage.id}
                    rank={i + 1}
                    title={passage.title}
                    text={passage.text}
                    shared={passage.shared}
                    onlyLabel={onlyLabel}
                    dotClass={dotClass}
                  />
                ))}
              </ol>
            )}
          </section>
        ))}
      </div>
    </div>
  );
}
