import { describe, expect, it, vi } from "vitest";

vi.mock("~/server/clients/db", () => ({ db: {} }));
vi.mock("~/server/clients/hydradb", () => ({
  isHydraConfigured: () => false,
  HYDRA_MAX_APP_BATCH: 25,
}));
vi.mock("~/server/clients/qstash", () => ({
  scheduleNextFire: vi.fn(),
  cancelScheduledFire: vi.fn(),
}));

import { createCustomTools, createRadarReadTools } from "../index";

// The Assistant thread gets only these (setup.ts): it reads Radar, and
// drafts, notes, marks and new competitors stay out of it.
describe("createRadarReadTools", () => {
  it("returns only read tools, with radar_search when HydraDB is configured", () => {
    expect(Object.keys(createRadarReadTools(false))).toEqual([
      "radar_queue",
      "radar_account",
      "radar_competitors",
    ]);
    expect(Object.keys(createRadarReadTools(true))).toEqual([
      "radar_queue",
      "radar_account",
      "radar_competitors",
      "radar_search",
    ]);
  });
});

// Radar tools exist only for an actor who passed the Radar gate (docs/
// radar-redesign-plan.md 6.4); everyone else gets the usual set.
describe("createCustomTools: Radar", () => {
  it("adds the Radar tools for a Radar actor and none otherwise", () => {
    const plain = createCustomTools("inst_1", "UTC", { hydra: false });
    expect(Object.keys(plain).filter((k) => k.startsWith("radar_"))).toEqual(
      [],
    );
    const radar = createCustomTools("inst_1", "UTC", {
      hydra: false,
      radar: {
        userId: "user_1",
        email: "radar@example.com",
        conversationId: "conv_1",
      },
    });
    expect(Object.keys(radar).filter((k) => k.startsWith("radar_"))).toEqual([
      "radar_queue",
      "radar_account",
      "radar_competitors",
      "radar_propose_action",
      "radar_note",
      "radar_add_competitor",
      "radar_mark_account",
    ]);
    expect(radar.radar_propose_action?.description).toContain(
      "Nothing is sent by this tool",
    );
  });

  it("keeps radar_competitors but drops radar_add_competitor in incognito", () => {
    const tools = createCustomTools("inst_1", "UTC", {
      hydra: false,
      incognito: true,
      radar: {
        userId: "user_1",
        email: "radar@example.com",
        conversationId: "conv_1",
      },
    });
    expect(tools.radar_competitors).toBeDefined();
    expect(tools.radar_add_competitor).toBeUndefined();
    expect(tools.radar_mark_account).toBeUndefined();
  });

  it("adds radar_search only when HydraDB is configured", () => {
    const actor = {
      userId: "user_1",
      email: "radar@example.com",
      conversationId: "conv_1",
    };
    const withHydra = createCustomTools("inst_1", "UTC", {
      hydra: true,
      radar: actor,
    });
    expect(withHydra.radar_search).toBeDefined();
    const incognito = createCustomTools("inst_1", "UTC", {
      hydra: true,
      incognito: true,
      radar: actor,
    });
    expect(incognito.radar_search).toBeDefined();
    expect(incognito.memory_save).toBeUndefined();
  });
});
