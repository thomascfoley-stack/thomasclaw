import { describe, expect, it, vi } from "vitest";

vi.mock("~/server/clients/db", () => ({ db: {} }));
vi.mock("~/server/clients/hydradb", () => ({ isHydraConfigured: () => false }));
vi.mock("~/server/clients/qstash", () => ({
  scheduleNextFire: vi.fn(),
  cancelScheduledFire: vi.fn(),
}));

import { createCustomTools } from "../index";

// Radar tools exist only for an actor who passed the Radar gate (docs/
// radar-redesign-plan.md 6.4); everyone else gets the usual set.
describe("createCustomTools: Radar", () => {
  it("adds the four Radar tools for a Radar actor and none otherwise", () => {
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
      "radar_propose_action",
      "radar_note",
    ]);
    expect(radar.radar_propose_action?.description).toContain(
      "Nothing is sent by this tool",
    );
  });
});
