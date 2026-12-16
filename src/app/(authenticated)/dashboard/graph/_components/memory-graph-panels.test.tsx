// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { GraphNode } from "./graph-model";
import { MemoryEntitySearch } from "./memory-entity-search";
import { MemoryGraphLegend } from "./memory-graph-legend";
import { MemoryGraphOverview } from "./memory-graph-overview";

afterEach(cleanup);

describe("the graph's search", () => {
  const search = (onSearchAll?: () => void) =>
    render(
      <MemoryEntitySearch
        nodes={[] as GraphNode[]}
        builtIn
        dotClassOf={() => ""}
        onPick={vi.fn()}
        onSearchAll={onSearchAll}
      />,
    );

  it("doesn't deny what is saved but too old for the graph", async () => {
    const onSearchAll = vi.fn();
    search(onSearchAll);
    await userEvent.type(screen.getByRole("combobox"), "note 4000");
    expect(screen.queryByText("Nothing by that name")).toBeNull();
    await userEvent.click(
      screen.getByRole("button", { name: "Search all of them" }),
    );
    expect(onSearchAll).toHaveBeenCalledTimes(1);
  });

  it("says so when there is nothing by that name at all", async () => {
    search();
    await userEvent.type(screen.getByRole("combobox"), "note 4000");
    expect(screen.getByText("Nothing by that name")).toBeVisible();
  });
});

it("counts one link as one, and says when the graph has only the newest", () => {
  const key = { entries: [], shown: 2, total: 2, builtIn: true };
  const { container, rerender } = render(
    <MemoryGraphLegend {...key} links={1} truncated={false} />,
  );
  expect(container).toHaveTextContent("2 of 2 shown · 1 link");
  expect(container.textContent).not.toContain("links");
  rerender(<MemoryGraphLegend {...key} links={2} truncated />);
  expect(screen.getByText(/newest memories and files/)).not.toHaveClass(
    "hidden",
  );
});

describe("the panel beside the graph", () => {
  const panel = (newestOnly: number | null) =>
    render(
      <MemoryGraphOverview
        topNodes={[]}
        stats={[{ label: "Saved", value: 4529 }]}
        sources={[
          { kind: "memory", count: 450 },
          { kind: "knowledge", count: 250 },
        ]}
        newestOnly={newestOnly}
        dotClassOf={() => ""}
        onPick={vi.fn()}
      />,
    );

  it("says that its counts are of the graph when that isn't everything", () => {
    panel(4529);
    expect(
      screen.getByText("In this graph: the newest 700 of 4,529 saved"),
    ).toBeVisible();
    expect(screen.queryByText("Learned from")).toBeNull();
  });

  it("leaves how to move to the graph itself", () => {
    const { container } = panel(null);
    expect(screen.getByText("Learned from")).toBeVisible();
    expect(container.textContent).not.toMatch(/click|scroll|drag/i);
  });
});
