import { beforeEach, describe, expect, it, vi } from "vitest";

const hydra = vi.hoisted(() => ({
  configured: true,
  ingest: vi.fn(),
  query: vi.fn(),
}));
vi.mock("~/server/clients/hydradb", () => ({
  isHydraConfigured: () => hydra.configured,
  hydraSkillCollectionFor: (instanceId: string) => `${instanceId}_skills`,
  hydraIngestMemories: hydra.ingest,
  hydraQuery: hydra.query,
}));

import type { SkillForPrompt } from "./skills";
import {
  indexSkillInHydra,
  selectSkillsForTurn,
  SKILL_SELECTION_THRESHOLD,
} from "./skill-retrieval";

function makeSkills(count: number): SkillForPrompt[] {
  return Array.from({ length: count }, (_, i) => ({
    name: `skill-${i}`,
    whenToUse: `use for topic ${i}`,
    instructions: ["do the thing"],
    requiredInputs: [],
  }));
}

const MANY = makeSkills(SKILL_SELECTION_THRESHOLD + 4);

describe("selectSkillsForTurn", () => {
  beforeEach(() => {
    hydra.configured = true;
    hydra.ingest.mockReset();
    hydra.query.mockReset();
    vi.spyOn(console, "error").mockImplementation(() => undefined);
  });

  it("returns every skill without calling HydraDB below the threshold", async () => {
    const few = makeSkills(SKILL_SELECTION_THRESHOLD);
    const result = await selectSkillsForTurn(few, "inst", "anything");
    expect(result).toEqual(few);
    expect(hydra.query).not.toHaveBeenCalled();
  });

  it("returns every skill when HydraDB is not configured", async () => {
    hydra.configured = false;
    const result = await selectSkillsForTurn(MANY, "inst", "anything");
    expect(result).toEqual(MANY);
    expect(hydra.query).not.toHaveBeenCalled();
  });

  it("returns every skill for an empty user message", async () => {
    const result = await selectSkillsForTurn(MANY, "inst", "   ");
    expect(result).toEqual(MANY);
    expect(hydra.query).not.toHaveBeenCalled();
  });

  it("narrows to the skills HydraDB matched", async () => {
    hydra.query.mockResolvedValue({
      hits: [
        { content: "Skill: skill-2\nWhen to use: use for topic 2" },
        { content: "Skill: skill-5\nWhen to use: use for topic 5" },
      ],
    });

    const result = await selectSkillsForTurn(MANY, "inst", "topic 2 please");

    expect(result.map((s) => s.name)).toEqual(["skill-2", "skill-5"]);
    expect(hydra.query).toHaveBeenCalledWith(
      expect.objectContaining({ collection: "inst_skills", mode: "fast" }),
    );
  });

  it("falls back to every skill when nothing matched", async () => {
    hydra.query.mockResolvedValue({
      hits: [{ content: "Skill: deleted-one" }],
    });
    const result = await selectSkillsForTurn(MANY, "inst", "unrelated");
    expect(result).toEqual(MANY);
  });

  it("falls back to every skill when HydraDB throws", async () => {
    hydra.query.mockRejectedValue(new Error("hydra down"));
    const result = await selectSkillsForTurn(MANY, "inst", "topic 2");
    expect(result).toEqual(MANY);
  });
});

describe("indexSkillInHydra", () => {
  beforeEach(() => {
    hydra.configured = true;
    hydra.ingest.mockReset();
    hydra.query.mockReset();
    vi.spyOn(console, "error").mockImplementation(() => undefined);
  });

  it("stores the marker line verbatim", async () => {
    hydra.ingest.mockResolvedValue({ saved: 1, ids: ["a"], errors: [] });

    await indexSkillInHydra("inst", {
      name: "book-flight",
      whenToUse: "the user wants to travel",
    });

    expect(hydra.ingest).toHaveBeenCalledWith({
      texts: ["Skill: book-flight\nWhen to use: the user wants to travel"],
      collection: "inst_skills",
      infer: false,
    });
  });

  it("does nothing when HydraDB is not configured", async () => {
    hydra.configured = false;
    await indexSkillInHydra("inst", { name: "x", whenToUse: "y" });
    expect(hydra.ingest).not.toHaveBeenCalled();
  });

  it("swallows ingest failures", async () => {
    hydra.ingest.mockRejectedValue(new Error("boom"));
    await expect(
      indexSkillInHydra("inst", { name: "x", whenToUse: "y" }),
    ).resolves.toBeUndefined();
  });
});
