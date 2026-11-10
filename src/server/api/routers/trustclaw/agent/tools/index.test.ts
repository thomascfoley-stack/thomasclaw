import { describe, expect, it, vi } from "vitest";

// The tool factories import the Prisma singleton (and, via the schedule tool,
// the QStash client) at module load. Tests only inspect the returned ToolSet
// shape, so the db never needs to exist.
vi.mock("~/server/clients/db", () => ({ db: {} }));

import { createCustomTools } from "./index";

describe("createCustomTools", () => {
  it("offers no memory tools without HydraDB, the only memory store", () => {
    const tools = createCustomTools("instance-1", "UTC", { hydra: false });
    expect(Object.keys(tools).sort()).toEqual([
      "generate_image",
      "office_status",
      "schedule",
      "smoke_break_ideas",
    ]);
  });

  it("drops BOTH memory tools in incognito mode", () => {
    // Advertising absent tools makes the model call undeclared names and
    // hallucinate saves - incognito must remove them entirely, not stub them.
    const tools = createCustomTools("instance-1", "UTC", {
      incognito: true,
      hydra: true,
    });
    expect(tools).not.toHaveProperty("knowledge_ingest");
    expect(tools).not.toHaveProperty("memory_save");
    expect(tools).not.toHaveProperty("memory_search");
  });

  it("keeps memory tools when incognito is explicitly false", () => {
    const tools = createCustomTools("instance-1", "UTC", {
      incognito: false,
      hydra: true,
    });
    expect(tools).toHaveProperty("memory_save");
    expect(tools).toHaveProperty("memory_search");
  });

  it("drops only the memory tools when the request opted out of memory", () => {
    const tools = createCustomTools("instance-1", "UTC", {
      memory: false,
      hydra: true,
    });
    expect(tools).not.toHaveProperty("memory_save");
    expect(tools).not.toHaveProperty("memory_search");
    expect(tools).toHaveProperty("hydra_search");
    expect(tools).toHaveProperty("knowledge_ingest");
  });

  it("always exposes the schedule tool", () => {
    for (const options of [{}, { incognito: true }, { incognito: false }]) {
      const tools = createCustomTools("instance-1", "UTC", options);
      expect(tools).toHaveProperty("schedule");
    }
  });

  describe("HydraDB tools", () => {
    it("are absent when hydra is off", () => {
      const tools = createCustomTools("instance-1", "UTC", { hydra: false });
      expect(tools).not.toHaveProperty("hydra_search");
      expect(tools).not.toHaveProperty("hydra_relations");
      expect(tools).not.toHaveProperty("knowledge_ingest");
      expect(tools).not.toHaveProperty("memory_save");
    });

    it("adds search, relations and remember when configured", () => {
      const tools = createCustomTools("instance-1", "UTC", { hydra: true });
      expect(Object.keys(tools).sort()).toEqual([
        "generate_image",
        "hydra_relations",
        "hydra_search",
        "knowledge_add_url",
        "knowledge_ingest",
        "memory_delete",
        "memory_save",
        "memory_search",
        "office_status",
        "schedule",
        "smoke_break_ideas",
      ]);
    });

    it("keeps read-only hydra tools but drops the write path in incognito", () => {
      const tools = createCustomTools("instance-1", "UTC", {
        hydra: true,
        incognito: true,
      });
      expect(tools).toHaveProperty("hydra_search");
      expect(tools).toHaveProperty("hydra_relations");
      expect(tools).not.toHaveProperty("knowledge_ingest");
      expect(tools).not.toHaveProperty("knowledge_add_url");
      expect(tools).not.toHaveProperty("memory_save");
    });
  });

  it("returns real tool definitions with descriptions and input schemas", () => {
    const tools = createCustomTools("instance-1", "America/New_York", {
      activeBucket: "work",
      hydra: true,
    });
    for (const [name, tool] of Object.entries(tools)) {
      expect(tool?.description, `${name} description`).toBeTruthy();
      expect(tool?.inputSchema, `${name} inputSchema`).toBeDefined();
      expect(tool?.execute, `${name} execute`).toBeTypeOf("function");
    }
  });
});
