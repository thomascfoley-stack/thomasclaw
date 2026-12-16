"use client";

import { useMemo, useState } from "react";
import { Search, X } from "lucide-react";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { searchEntities, type GraphNode } from "./graph-model";

// Find anything in the graph by name, drawn or not; picking one selects it and
// flies the camera there.
export function MemoryEntitySearch({
  nodes,
  builtIn,
  dotClassOf,
  onPick,
  onSearchAll,
}: {
  nodes: GraphNode[];
  builtIn: boolean;
  dotClassOf: (node: GraphNode) => string;
  onPick: (id: string) => void;
  // Set when older memories are left out of the graph: goes to where all of
  // them can be searched.
  onSearchAll?: () => void;
}) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const results = useMemo(() => searchEntities(nodes, query), [nodes, query]);
  const showList = open && query.trim().length > 0;

  const pick = (node: GraphNode) => {
    onPick(node.id);
    setQuery(node.label);
    setOpen(false);
  };

  return (
    <div className="relative w-full sm:w-72">
      <Search
        className="text-muted-foreground pointer-events-none absolute top-1/2 left-3 z-10 size-4 -translate-y-1/2"
        aria-hidden="true"
      />
      <Input
        value={query}
        placeholder={
          builtIn
            ? "Find a memory, file or word…"
            : "Find a person, company, topic…"
        }
        aria-label="Search the graph"
        role="combobox"
        aria-expanded={showList}
        aria-controls="memory-entity-results"
        aria-autocomplete="list"
        className="bg-background/90 h-10 pr-9 pl-9 shadow-sm backdrop-blur sm:h-9"
        onChange={(e) => {
          setQuery(e.target.value);
          setActive(0);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onKeyDown={(e) => {
          if (!showList || results.length === 0) return;
          if (e.key === "ArrowDown") {
            e.preventDefault();
            setActive((i) => (i + 1) % results.length);
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            setActive((i) => (i - 1 + results.length) % results.length);
          } else if (e.key === "Enter") {
            e.preventDefault();
            const node = results[active];
            if (node) pick(node);
          } else if (e.key === "Escape") {
            setOpen(false);
          }
        }}
      />
      {query && (
        <Button
          variant="ghost"
          size="icon"
          className="absolute top-1/2 right-1 size-8 -translate-y-1/2"
          aria-label="Clear search"
          onClick={() => {
            setQuery("");
            setOpen(false);
          }}
        >
          <X className="size-4" />
        </Button>
      )}
      {showList && (
        <ul
          id="memory-entity-results"
          role="listbox"
          className="bg-popover text-popover-foreground border-border absolute top-full right-0 left-0 z-30 mt-1 max-h-80 overflow-y-auto rounded-lg border p-1 shadow-md"
        >
          {results.length === 0 ? (
            <li className="text-muted-foreground px-3 py-2 text-sm">
              {onSearchAll ? (
                <>
                  Not among the newest memories.{" "}
                  <button
                    type="button"
                    className="text-foreground underline underline-offset-4"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={onSearchAll}
                  >
                    Search all of them
                  </button>
                </>
              ) : (
                "Nothing by that name"
              )}
            </li>
          ) : (
            results.map((node, i) => (
              <li key={node.id} role="option" aria-selected={i === active}>
                <button
                  type="button"
                  className={`flex w-full items-center gap-2 rounded-md px-2 py-2 text-left text-sm ${
                    i === active ? "bg-accent text-accent-foreground" : ""
                  }`}
                  onMouseDown={(e) => e.preventDefault()}
                  onMouseEnter={() => setActive(i)}
                  onClick={() => pick(node)}
                >
                  <span
                    className={`size-2 shrink-0 rounded-full ${dotClassOf(node)}`}
                  />
                  <span className="min-w-0 flex-1 truncate">{node.label}</span>
                  <span className="text-muted-foreground shrink-0 text-xs capitalize">
                    {node.type}
                  </span>
                </button>
              </li>
            ))
          )}
        </ul>
      )}
    </div>
  );
}
