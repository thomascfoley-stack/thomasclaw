import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ hydraQuery: vi.fn() }));

vi.mock("~/server/clients/db", () => ({ db: {} }));
vi.mock("~/server/clients/hydradb", () => ({
  isHydraConfigured: () => true,
  hydraCollectionFor: (instanceId: string) => `col_${instanceId}`,
  hydraQuery: mocks.hydraQuery,
}));

import { createHydraSearchTool } from "./hydra-search";

const file = { content: "The lease", sourceType: "file" };
const turn = { content: "User: the lease", sourceType: "conversation_turn" };

function search(memory: boolean, type?: "all" | "memory") {
  const tool = createHydraSearchTool("i1", { memory });
  return tool.execute!(
    { query: "lease", type },
    { toolCallId: "t", messages: [] },
  );
}

beforeEach(() => {
  mocks.hydraQuery.mockReset().mockResolvedValue({ hits: [file, turn] });
});

describe("hydra_search with HydraDB", () => {
  it("asks it for everything", async () => {
    expect(await search(true)).toEqual({ found: true, results: [file, turn] });
    expect(mocks.hydraQuery).toHaveBeenCalledWith({
      query: "lease",
      type: "all",
      maxResults: 8,
      collection: "col_i1",
    });
  });

  it("gives back no memories and no chats when memory is turned off", async () => {
    expect(await search(false, "memory")).toEqual({
      found: true,
      results: [file],
    });
    expect(mocks.hydraQuery).toHaveBeenCalledWith(
      expect.objectContaining({ type: "knowledge" }),
    );
  });
});
